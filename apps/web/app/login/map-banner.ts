import type { TranslationKey } from "@/lib/i18n/translations";

/** Map raw Supabase Auth / app redirect messages to i18n keys. */
export function mapLoginBannerMessage(
  raw: string | undefined | null
): { kind: "error" | "notice"; key: TranslationKey } | { kind: "raw"; text: string } | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (
    lower.includes("email rate limit exceeded") ||
    lower.includes("over_email_send_rate_limit") ||
    lower.includes("over email send rate limit")
  ) {
    return { kind: "error", key: "signupEmailRateLimited" };
  }

  if (lower.includes("signup requires a valid invite")) {
    return { kind: "error", key: "signupRequiresInvite" };
  }

  if (lower.includes("too many attempts")) {
    return { kind: "error", key: "loginTooManyAttempts" };
  }

  if (lower.includes("already registered")) {
    return { kind: "notice", key: "signupAlreadyRegistered" };
  }

  if (
    lower.includes("new link is on its way") ||
    lower.includes("if that email is unconfirmed")
  ) {
    return { kind: "notice", key: "signupResendSent" };
  }

  if (
    lower.includes("check your inbox") ||
    lower.includes("confirmation link") ||
    lower.includes("didn't get it")
  ) {
    return { kind: "notice", key: "signupCheckInbox" };
  }

  if (lower.includes("enter an email first")) {
    return { kind: "error", key: "signupEnterEmailFirst" };
  }

  if (
    lower.includes("missing its token") ||
    lower.includes("verification link is missing")
  ) {
    return { kind: "error", key: "authLinkMissingToken" };
  }

  return { kind: "raw", text: raw };
}
