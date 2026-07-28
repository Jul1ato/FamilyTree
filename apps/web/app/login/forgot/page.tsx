import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { loginRateLimit } from "@/lib/ratelimit";
import { mapLoginBannerMessage } from "@/app/login/map-banner";

export const dynamic = "force-dynamic";

// Build the absolute URL Supabase should redirect users back to after
// they click the link in the reset email. Same logic as the main login
// page so localhost stays http, everything else https.
async function buildResetRedirect(nextParam: string): Promise<string> {
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("host") ?? "";
  const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  const proto = h.get("x-forwarded-proto") ?? (isLocal ? "http" : "https");
  const origin = host
    ? `${proto}://${host}`
    : process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  // Route the email link through /auth/callback so the existing PKCE
  // code-exchange path runs and writes session cookies before the
  // user lands on /auth/reset (which assumes a session).
  const dest = `/auth/reset?next=${encodeURIComponent(nextParam)}`;
  return `${origin}/auth/callback?next=${encodeURIComponent(dest)}`;
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    sent?: string;
    email?: string;
  }>;
}) {
  const { next = "/trees", error, sent, email: prefilledEmail } = await searchParams;
  const t = await getT();
  const mapped = mapLoginBannerMessage(error);
  const errorText =
    mapped?.kind === "error"
      ? t(mapped.key)
      : mapped?.kind === "notice"
        ? t(mapped.key)
        : mapped?.kind === "raw"
          ? mapped.text
          : error ?? null;

  async function requestReset(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim();
    const nextParam = String(formData.get("next") ?? "/trees");
    if (!email) {
      redirect(
        `/login/forgot?error=${encodeURIComponent("Enter your email.")}&next=${encodeURIComponent(nextParam)}`
      );
    }

    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const ip = h.get("x-forwarded-for") ?? "unknown";
    const { success } = await loginRateLimit.limit(ip);
    if (!success) {
      redirect(
        `/login/forgot?error=${encodeURIComponent("Too many attempts. Wait a minute.")}&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextParam)}`
      );
    }

    const db = await createSupabaseServerClient();
    const redirectTo = await buildResetRedirect(nextParam);
    // Supabase intentionally returns success even when the email
    // doesn't exist (anti-enumeration). Real delivery failures (rate
    // limit, hook unreachable) still surface as errors — show those.
    const { error: resetError } = await db.auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    if (resetError) {
      redirect(
        `/login/forgot?error=${encodeURIComponent(resetError.message)}&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextParam)}`
      );
    }

    redirect(
      `/login/forgot?sent=1&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextParam)}`
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <Link
        href={`/login?next=${encodeURIComponent(next)}`}
        className="mb-6 text-sm text-neutral-500 hover:text-neutral-900"
      >
        ← {t("back")}
      </Link>

      <h1 className="mb-1 text-2xl font-semibold">{t("forgotPasswordTitle")}</h1>
      <p className="mb-6 text-sm text-neutral-600">{t("forgotPasswordHelp")}</p>

      {errorText ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {errorText}
        </div>
      ) : null}

      {sent === "1" ? (
        <div className="mb-4 rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {t("forgotPasswordSent", { email: prefilledEmail ?? "" })}
        </div>
      ) : null}

      <form action={requestReset} className="flex flex-col gap-3">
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
        <button
          type="submit"
          className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {t("sendResetLink")}
        </button>
      </form>
    </main>
  );
}
