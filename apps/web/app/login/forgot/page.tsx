import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import {
  forgotPasswordDedupe,
  forgotPasswordRateLimit,
  limitByIp,
} from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { mapLoginBannerMessage } from "@/app/login/map-banner";
import { authCallbackRedirect } from "@/lib/auth/email-redirect";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const dynamic = "force-dynamic";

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
    mapped?.kind === "error" || mapped?.kind === "notice"
      ? t(mapped.key, mapped.vars)
      : mapped?.kind === "raw"
        ? mapped.text
        : error ?? null;
  const justSent = sent === "1";

  async function requestReset(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim();
    const nextParam = String(formData.get("next") ?? "/trees");
    if (!email) {
      redirect(
        `/login/forgot?error=${encodeURIComponent("Enter your email.")}&next=${encodeURIComponent(nextParam)}`
      );
    }

    const sentOk = (em: string) =>
      `/login/forgot?sent=1&email=${encodeURIComponent(em)}&next=${encodeURIComponent(nextParam)}`;

    // Double-submit / rapid retry: pretend success without calling Auth again.
    if (await forgotPasswordDedupe.shouldSkip(email)) {
      redirect(sentOk(email));
    }
    // Claim the slot before awaiting Auth so a parallel double-submit skips.
    await forgotPasswordDedupe.markSent(email);

    const { headers: importHeaders } = await import("next/headers");
    const h = await importHeaders();
    const { success } = await limitByIp(forgotPasswordRateLimit, getClientIp(h));
    if (!success) {
      await forgotPasswordDedupe.clear(email);
      redirect(
        `/login/forgot?error=${encodeURIComponent("Too many attempts. Wait a minute.")}&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextParam)}`
      );
    }

    const db = await createSupabaseServerClient();
    // Always app.stamboom.xyz (never marketing apex) → /auth/callback → /auth/reset
    const redirectTo = await authCallbackRedirect(
      `/auth/reset?next=${encodeURIComponent(nextParam)}`
    );
    // Supabase intentionally returns success even when the email
    // doesn't exist (anti-enumeration). Real delivery failures (rate
    // limit, hook unreachable) still surface as errors — show those.
    const captchaToken =
      String(formData.get("cf-turnstile-response") ?? "") || undefined;
    const { error: resetError } = await db.auth.resetPasswordForEmail(email, {
      redirectTo,
      captchaToken,
    });
    const { recordAuthEvent } = await import("@/lib/audit/auth-events");
    await recordAuthEvent({
      event: "password_reset_requested",
      email,
      headers: h,
      metadata: resetError ? { error: resetError.message } : undefined,
    });
    if (resetError) {
      await forgotPasswordDedupe.clear(email);
      redirect(
        `/login/forgot?error=${encodeURIComponent(resetError.message)}&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextParam)}`
      );
    }

    redirect(sentOk(email));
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

      {justSent ? (
        <div className="space-y-4">
          <div className="rounded border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-medium">{t("forgotPasswordSentTitle")}</p>
            <p className="mt-2">{t("forgotPasswordSent", { email: prefilledEmail ?? "" })}</p>
            {prefilledEmail ? (
              <p className="mt-3 break-all rounded bg-white/70 px-2 py-1.5 font-mono text-xs text-emerald-950">
                {prefilledEmail}
              </p>
            ) : null}
          </div>
          <p className="text-center text-xs text-neutral-500">
            <Link
              href={`/login/forgot?email=${encodeURIComponent(prefilledEmail ?? "")}&next=${encodeURIComponent(next)}`}
              className="underline underline-offset-2 hover:text-neutral-800"
            >
              {t("forgotPasswordSendAgain")}
            </Link>
          </p>
        </div>
      ) : (
        <ForgotPasswordForm
          action={requestReset}
          next={next}
          defaultEmail={prefilledEmail}
        />
      )}
    </main>
  );
}
