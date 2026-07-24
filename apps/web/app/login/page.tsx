import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { loginRateLimit } from "@/lib/ratelimit";
import { resolveOpenInvite } from "@/lib/auth/invite-gate";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { SignInForm } from "./SignInForm";
import { SignUpForm } from "./SignUpForm";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { mapLoginBannerMessage } from "./map-banner";

// Compute the absolute URL Supabase should embed in the confirmation email.
// Uses request headers so preview deploys work without reconfiguring the env;
// falls back to NEXT_PUBLIC_SITE_URL. localhost defaults to http, everything
// else to https — the previous code defaulted to https even for localhost,
// producing broken links like https://localhost:3000/auth/callback.
async function buildEmailRedirectTo(nextParam: string): Promise<string> {
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("host") ?? "";
  const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  const proto = h.get("x-forwarded-proto") ?? (isLocal ? "http" : "https");
  const origin = host
    ? `${proto}://${host}`
    : process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  return `${origin}/auth/callback?next=${encodeURIComponent(nextParam)}`;
}

function signupRedirect(opts: {
  next: string;
  error?: string;
  notice?: string;
  email?: string;
  showResend?: boolean;
}) {
  const q = new URLSearchParams();
  q.set("mode", "signup");
  q.set("next", opts.next);
  if (opts.error) q.set("error", opts.error);
  if (opts.notice) q.set("notice", opts.notice);
  if (opts.email) q.set("email", opts.email);
  if (opts.showResend) q.set("showResend", "1");
  redirect(`/login?${q.toString()}`);
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    notice?: string;
    mode?: string;
    email?: string;
    showResend?: string;
  }>;
}) {
  const {
    next = "/trees",
    error,
    notice,
    mode,
    email: prefilledEmail,
    showResend,
  } = await searchParams;
  const isSignup = mode === "signup";
  // Soft-fail invite peek so a slow/unreachable DB doesn't hang the form.
  const openInvite = isSignup
    ? await Promise.race([
        resolveOpenInvite(next),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]).then((r) => r ?? { ok: false as const, reason: "invalid" as const })
    : null;
  const signupAllowed = isSignup && openInvite?.ok === true;
  const t = await getT();

  const mappedError = mapLoginBannerMessage(error);
  const mappedNotice = mapLoginBannerMessage(notice);
  // Prefer explicit notice param; also promote mapped "notice" keys that
  // arrived via legacy ?error= redirects.
  const errorText =
    mappedError?.kind === "error"
      ? t(mappedError.key)
      : mappedError?.kind === "raw"
        ? mappedError.text
        : mappedError?.kind === "notice"
          ? null
          : null;
  const noticeText =
    mappedNotice?.kind === "notice"
      ? t(mappedNotice.key)
      : mappedNotice?.kind === "raw"
        ? mappedNotice.text
        : mappedError?.kind === "notice"
          ? t(mappedError.key)
          : null;

  async function signIn(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const ip = h.get("x-forwarded-for") ?? "unknown";
    const { success } = await loginRateLimit.limit(ip);
    if (!success) {
      redirect(
        `/login?error=${encodeURIComponent("Too many attempts. Wait a minute.")}&next=${encodeURIComponent(nextParam)}`
      );
    }
    const db = await createSupabaseServerClient();
    const { error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      redirect(
        `/login?error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`
      );
    }
    // If the user has a verified TOTP factor, currentLevel will be
    // aal1 and nextLevel aal2 after a password sign-in — route them
    // through the MFA challenge before landing on the app.
    const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.currentLevel !== aal.nextLevel) {
      redirect(`/login/mfa?next=${encodeURIComponent(nextParam)}`);
    }
    redirect(nextParam);
  }

  async function signUp(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const invite = await resolveOpenInvite(nextParam);
    if (!invite.ok) {
      signupRedirect({
        next: nextParam,
        error: "Signup requires a valid invite link.",
      });
    }
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { data, error } = await db.auth.signUp({
      email,
      password,
      options: { emailRedirectTo },
    });
    if (error) {
      signupRedirect({
        next: nextParam,
        error: error.message,
        email,
      });
    }
    // Supabase obfuscates already-registered emails by returning a user with
    // an empty `identities` array and NOT sending a new confirmation email.
    // Detect that so we can offer a resend option instead of leaving the user
    // staring at an inbox that will never receive anything.
    const alreadyRegistered =
      !!data.user && (!data.user.identities || data.user.identities.length === 0);
    const notice = alreadyRegistered
      ? "This email is already registered. Check your inbox/spam, or resend the verification below."
      : "Check your inbox (and spam folder) for a confirmation link. Didn't get it? Resend below.";
    signupRedirect({
      next: nextParam,
      notice,
      email,
      showResend: true,
    });
  }

  async function resendVerification(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    if (!email) {
      signupRedirect({
        next: nextParam,
        error: "Enter an email first.",
      });
    }
    // Resend is part of the signup flow — still require a live invite so
    // this endpoint can't be used as an open signup backdoor.
    const invite = await resolveOpenInvite(nextParam);
    if (!invite.ok) {
      signupRedirect({
        next: nextParam,
        error: "Signup requires a valid invite link.",
      });
    }
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { error } = await db.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo },
    });
    if (error) {
      signupRedirect({
        next: nextParam,
        error: error.message,
        email,
        showResend: true,
      });
    }
    signupRedirect({
      next: nextParam,
      notice: "If that email is unconfirmed, a new link is on its way.",
      email,
      showResend: true,
    });
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="mb-1 text-2xl font-semibold">{t("appName")}</h1>
          <p className="text-sm text-neutral-600">
            {isSignup
              ? signupAllowed
                ? t("createAnAccount")
                : t("signupInviteOnlyTitle")
              : t("signInToContinue")}
          </p>
        </div>
        <LanguageSwitcher />
      </div>

      {errorText ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {errorText}
        </div>
      ) : null}

      {noticeText ? (
        <div className="mb-4 rounded border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">
          {noticeText}
        </div>
      ) : null}

      {isSignup && !signupAllowed ? (
        <div className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          {t("signupBlockedNoInvite")}
        </div>
      ) : null}

      {signupAllowed ? (
        <div className="mb-4 rounded border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">
          {t("signupViaInviteNotice")}
          {openInvite && openInvite.ok ? (
            <p className="mt-2 text-xs text-neutral-500">
              {t("signupViaInviteTree", {
                name: openInvite.treeName,
                role: treeRoleLabel(t, openInvite.role),
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      {!isSignup || signupAllowed ? (
        <>
          <div className="mb-4 flex flex-col gap-3">
            <GoogleSignInButton next={next} />
            <div className="flex items-center gap-3 text-xs uppercase text-neutral-500">
              <span className="h-px flex-1 bg-neutral-200" />
              {t("orDivider")}
              <span className="h-px flex-1 bg-neutral-200" />
            </div>
          </div>

          {signupAllowed ? (
            <SignUpForm action={signUp} next={next} defaultEmail={prefilledEmail} />
          ) : (
            <SignInForm action={signIn} next={next} />
          )}
        </>
      ) : null}

      {showResend === "1" && signupAllowed ? (
        <form action={resendVerification} className="mt-6 border-t border-neutral-200 pt-4">
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="email" value={prefilledEmail ?? ""} />
          <p className="mb-2 text-xs text-neutral-500">
            {t("resendVerificationPrompt", { email: prefilledEmail ?? "" })}
          </p>
          <button
            type="submit"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
          >
            {t("resendVerificationButton")}
          </button>
        </form>
      ) : null}

      <p className="mt-6 text-center text-xs text-neutral-500">
        {isSignup ? (
          <a href={`/login?next=${encodeURIComponent(next)}`} className="underline">
            {t("alreadyHaveAccount")}
          </a>
        ) : (
          <span>{t("needAnAccountInviteOnly")}</span>
        )}
      </p>

      <p className="mt-4 text-center text-xs text-neutral-400">
        <a href="/terms" className="underline">
          Terms
        </a>
        {" · "}
        <a href="/privacy" className="underline">
          Privacy
        </a>
      </p>
    </main>
  );
}
