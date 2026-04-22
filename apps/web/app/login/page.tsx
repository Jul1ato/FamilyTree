import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { loginRateLimit } from "@/lib/ratelimit";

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

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    mode?: string;
    email?: string;
    showResend?: string;
  }>;
}) {
  const { next = "/trees", error, mode, email: prefilledEmail, showResend } = await searchParams;
  const isSignup = mode === "signup";
  const t = await getT();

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
      redirect(`/login?error=${encodeURIComponent("Too many attempts. Wait a minute.")}&next=${encodeURIComponent(nextParam)}`);
    }
    const db = await createSupabaseServerClient();
    const { error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      redirect(`/login?error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`);
    }
    redirect(nextParam);
  }

  async function signUp(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { data, error } = await db.auth.signUp({ email, password, options: { emailRedirectTo } });
    if (error) {
      redirect(`/login?mode=signup&error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`);
    }
    // Supabase obfuscates already-registered emails by returning a user with
    // an empty `identities` array and NOT sending a new confirmation email.
    // Detect that so we can offer a resend option instead of leaving the user
    // staring at an inbox that will never receive anything.
    const alreadyRegistered = !!data.user && (!data.user.identities || data.user.identities.length === 0);
    const msg = alreadyRegistered
      ? "This email is already registered. Check your inbox/spam, or resend the verification below."
      : "Check your inbox (and spam folder) for a confirmation link. Didn't get it? Resend below.";
    redirect(
      `/login?error=${encodeURIComponent(msg)}&email=${encodeURIComponent(email)}&showResend=1&next=${encodeURIComponent(nextParam)}`
    );
  }

  async function resendVerification(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    if (!email) {
      redirect(`/login?error=${encodeURIComponent("Enter an email first.")}&next=${encodeURIComponent(nextParam)}`);
    }
    const db = await createSupabaseServerClient();
    const emailRedirectTo = await buildEmailRedirectTo(nextParam);
    const { error } = await db.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo },
    });
    if (error) {
      redirect(
        `/login?error=${encodeURIComponent(error.message)}&email=${encodeURIComponent(email)}&showResend=1&next=${encodeURIComponent(nextParam)}`
      );
    }
    redirect(
      `/login?error=${encodeURIComponent("If that email is unconfirmed, a new link is on its way.")}&email=${encodeURIComponent(email)}&showResend=1&next=${encodeURIComponent(nextParam)}`
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="mb-1 text-2xl font-semibold">{t("appName")}</h1>
          <p className="text-sm text-neutral-600">
            {isSignup ? t("createAnAccount") : t("signInToContinue")}
          </p>
        </div>
        <LanguageSwitcher />
      </div>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <form action={isSignup ? signUp : signIn} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-1 text-sm">
          {t("emailLabel")}
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            defaultValue={prefilledEmail ?? ""}
            className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("passwordLabel")}
          <input
            type="password"
            name="password"
            required
            minLength={6}
            autoComplete={isSignup ? "new-password" : "current-password"}
            className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
          />
        </label>
        <button
          type="submit"
          className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {isSignup ? t("createAccount") : t("signIn")}
        </button>
      </form>

      {showResend === "1" ? (
        <form action={resendVerification} className="mt-6 border-t border-neutral-200 pt-4">
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="email" value={prefilledEmail ?? ""} />
          <p className="mb-2 text-xs text-neutral-500">
            Didn&apos;t receive the verification email for{" "}
            <span className="font-medium text-neutral-700">{prefilledEmail}</span>?
          </p>
          <button
            type="submit"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Resend verification email
          </button>
        </form>
      ) : null}

      <p className="mt-6 text-center text-xs text-neutral-500">
        {isSignup ? (
          <a href={`/login?next=${encodeURIComponent(next)}`} className="underline">
            {t("alreadyHaveAccount")}
          </a>
        ) : (
          <a href={`/login?mode=signup&next=${encodeURIComponent(next)}`} className="underline">
            {t("needAnAccount")}
          </a>
        )}
      </p>
    </main>
  );
}
