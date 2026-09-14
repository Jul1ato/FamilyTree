import { getLocale } from "@/lib/i18n/server";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import {
  limitByIp,
  loginRateLimit,
  resendVerificationEmailRateLimit,
  resendVerificationRateLimit,
  signUpEmailRateLimit,
  signUpRateLimit,
} from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { resolveOpenInvite } from "@/lib/auth/invite-gate";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { SignInForm } from "./SignInForm";
import { SignUpForm } from "./SignUpForm";
import { TurnstileWidget } from "./TurnstileWidget";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { mapLoginBannerMessage } from "./map-banner";
import { authCallbackRedirect } from "@/lib/auth/email-redirect";

async function buildEmailRedirectTo(nextParam: string): Promise<string> {
  return authCallbackRedirect(nextParam);
}

function signupRedirect(opts: {
  next: string;
  error?: string;
  notice?: string;
  email?: string;
  showResend?: boolean;
  /** Hide the signup form and show the post-signup confirmation panel. */
  confirm?: boolean;
}) {
  const q = new URLSearchParams();
  q.set("mode", "signup");
  q.set("next", opts.next);
  if (opts.error) q.set("error", opts.error);
  if (opts.notice) q.set("notice", opts.notice);
  if (opts.email) q.set("email", opts.email);
  if (opts.showResend) q.set("showResend", "1");
  if (opts.confirm) q.set("confirm", "1");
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
    confirm?: string;
  }>;
}) {
  const {
    next = "/trees",
    error,
    notice,
    mode,
    email: prefilledEmail,
    showResend,
    confirm,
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
  // After a successful signup (or resend), hide the form and show confirmation.
  // `confirm=1` is the explicit flag; `showResend=1` covers older redirects.
  const awaitingEmailConfirm =
    isSignup && (confirm === "1" || showResend === "1");
  const t = await getT();

  const mappedError = mapLoginBannerMessage(error);
  const mappedNotice = mapLoginBannerMessage(notice);
  // Prefer explicit notice param; also promote mapped "notice" keys that
  // arrived via legacy ?error= redirects.
  const errorText =
    mappedError?.kind === "error"
      ? t(mappedError.key, mappedError.vars)
      : mappedError?.kind === "raw"
        ? mappedError.text
        : mappedError?.kind === "notice"
          ? null
          : null;
  const noticeKey =
    mappedNotice?.kind === "notice"
      ? mappedNotice.key
      : mappedError?.kind === "notice"
        ? mappedError.key
        : null;
  const noticeVars =
    mappedNotice?.kind === "notice"
      ? mappedNotice.vars
      : mappedError?.kind === "notice"
        ? mappedError.vars
        : undefined;
  const noticeText =
    mappedNotice?.kind === "raw"
      ? mappedNotice.text
      : mappedError?.kind === "raw" && !errorText
        ? mappedError.text
        : null;
  const isAlreadyRegistered = noticeKey === "signupAlreadyRegistered";
  const confirmTitle = isAlreadyRegistered
    ? t("signupAlreadyRegisteredTitle")
    : t("signupSuccessTitle");
  const confirmBody =
    noticeKey === "signupResendSent"
      ? t("signupResendSent", noticeVars)
      : isAlreadyRegistered
        ? t("signupAlreadyRegistered", noticeVars)
        : t("signupSuccessBody", {
            email: prefilledEmail || t("emailLabel").toLowerCase(),
          });

  async function signIn(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const { success } = await limitByIp(loginRateLimit, getClientIp(h));
    if (!success) {
      redirect(
        `/login?error=${encodeURIComponent("Too many attempts. Wait a minute.")}&next=${encodeURIComponent(nextParam)}`
      );
    }
    const captchaToken =
      String(formData.get("cf-turnstile-response") ?? "") || undefined;
    const db = await createSupabaseServerClient();
    const { data: signIn, error } = await db.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    const { recordAuthEvent } = await import("@/lib/audit/auth-events");
    if (error) {
      await recordAuthEvent({
        event: "login_failure",
        email,
        headers: h,
        metadata: { reason: error.message },
      });
      redirect(
        `/login?error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`
      );
    }
    // If the user has any verified second factor, route them through the
    // challenge before they land on the app. The login_success row is
    // written on the far side (mfaVerifyChallenge /
    // webauthnFinishAuthentication), not here.
    //
    // Asked of Postgres, via the same helper every gated page uses, and
    // NOT of getAuthenticatorAssuranceLevel(). That helper derives
    // "does a factor exist" from GoTrue's own factor list, which has
    // never heard of a security key (0056) — so a key-only account would
    // sail past this redirect, land on /trees, get bounced to the
    // challenge from there, and end up with TWO login_success rows in
    // the trail the recovery runbook tells the owner to read: one here
    // and one on the far side.
    const { needsMfaChallenge } = await import("@/lib/auth/mfa-routing-gate");
    const gate = await needsMfaChallenge(db, signIn?.session?.access_token);
    if (gate.challenge) {
      redirect(`/login/mfa?next=${encodeURIComponent(nextParam)}`);
    }
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) redirect("/login");
    await recordAuthEvent({
      event: "login_success",
      userId: user.id,
      email: user.email ?? null,
      headers: h,
    });
    const { resolvePostAuthDestination } = await import(
      "@/lib/auth/post-auth-destination"
    );
    redirect(await resolvePostAuthDestination(db, user.id, nextParam));
  }

  async function signUp(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const [{ success: ipOk }, { success: emailOk }] = await Promise.all([
      limitByIp(signUpRateLimit, getClientIp(h)),
      signUpEmailRateLimit.limit(email.trim().toLowerCase()),
    ]);
    if (!ipOk || !emailOk) {
      signupRedirect({
        next: nextParam,
        error: "Too many attempts. Wait a while and try again.",
        email,
      });
    }
    const invite = await resolveOpenInvite(nextParam);
    if (!invite.ok) {
      signupRedirect({
        next: nextParam,
        error: "Signup requires a valid invite link.",
      });
    }
    // Reject known-breached passwords (see lib/auth/pwned-password.ts).
    // Fails open if HIBP is unreachable.
    const { rejectIfPwned } = await import("@/lib/auth/pwned-password");
    const pwnedMessage = await rejectIfPwned(password);
    if (pwnedMessage) {
      signupRedirect({ next: nextParam, error: pwnedMessage, email });
    }
    const captchaToken =
      String(formData.get("cf-turnstile-response") ?? "") || undefined;
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { data, error } = await db.auth.signUp({
      email,
      password,
      options: { emailRedirectTo, captchaToken, data: { locale: await getLocale() } },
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
      confirm: true,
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
        confirm: true,
        showResend: true,
      });
    }
    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const [{ success: ipOk }, { success: emailOk }] = await Promise.all([
      limitByIp(resendVerificationRateLimit, getClientIp(h)),
      resendVerificationEmailRateLimit.limit(email.trim().toLowerCase()),
    ]);
    if (!ipOk || !emailOk) {
      signupRedirect({
        next: nextParam,
        error: "Too many attempts. Wait a while and try again.",
        confirm: true,
        showResend: true,
        email,
      });
    }
    // Resend is part of the signup flow — still require a live invite so
    // this endpoint can't be used as an open signup backdoor.
    const invite = await resolveOpenInvite(nextParam);
    if (!invite.ok) {
      signupRedirect({
        next: nextParam,
        error: "Signup requires a valid invite link.",
        confirm: true,
        showResend: true,
        email,
      });
    }
    const captchaToken =
      String(formData.get("cf-turnstile-response") ?? "") || undefined;
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { error } = await db.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo, captchaToken },
    });
    if (error) {
      signupRedirect({
        next: nextParam,
        error: error.message,
        email,
        showResend: true,
        confirm: true,
      });
    }
    signupRedirect({
      next: nextParam,
      notice: "If that email is unconfirmed, a new link is on its way.",
      email,
      showResend: true,
      confirm: true,
    });
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="mb-1 text-2xl font-semibold">{t("appName")}</h1>
          <p className="text-sm text-neutral-600">
            {awaitingEmailConfirm
              ? confirmTitle
              : isSignup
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

      {awaitingEmailConfirm ? (
        <div className="mb-4 rounded border border-green-200 bg-green-50 p-4 text-sm text-green-950">
          <p className="font-medium">{confirmTitle}</p>
          <p className="mt-2 text-green-900">{confirmBody}</p>
          {prefilledEmail ? (
            <p className="mt-3 break-all rounded bg-white/70 px-2 py-1.5 font-mono text-xs text-green-950">
              {prefilledEmail}
            </p>
          ) : null}
        </div>
      ) : noticeText ? (
        <div className="mb-4 rounded border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">
          {noticeText}
        </div>
      ) : null}

      {isSignup && !signupAllowed && !awaitingEmailConfirm ? (
        <div className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          {t("signupBlockedNoInvite")}
        </div>
      ) : null}

      {signupAllowed && !awaitingEmailConfirm ? (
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

      {(!isSignup || signupAllowed) && !awaitingEmailConfirm ? (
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

      {awaitingEmailConfirm ? (
        <form action={resendVerification} className="mt-2">
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="email" value={prefilledEmail ?? ""} />
          <p className="mb-2 text-xs text-neutral-500">
            {t("resendVerificationPrompt", { email: prefilledEmail ?? "" })}
          </p>
          <TurnstileWidget />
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
            {awaitingEmailConfirm ? t("backToSignIn") : t("alreadyHaveAccount")}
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
