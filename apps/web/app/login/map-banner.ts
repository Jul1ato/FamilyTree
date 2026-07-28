import type { TranslationKey } from "@/lib/i18n/translations";

type BannerVars = Record<string, string | number>;

export type MappedLoginBanner =
  | { kind: "error" | "notice"; key: TranslationKey; vars?: BannerVars }
  | { kind: "raw"; text: string };

/** Map raw Supabase Auth / app redirect messages to i18n keys. */
export function mapLoginBannerMessage(
  raw: string | undefined | null
): MappedLoginBanner | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (
    lower.includes("email rate limit exceeded") ||
    lower.includes("over_email_send_rate_limit") ||
    lower.includes("over email send rate limit")
  ) {
    return { kind: "error", key: "signupEmailRateLimited" };
  }

  // Supabase per-user email cooldown (default 60s): password reset, signup, OTP.
  // e.g. "For security purposes, you can only request this after 40 seconds."
  if (
    lower.includes("only request this") ||
    lower.includes("once every") ||
    lower.includes("frequency limit")
  ) {
    const seconds = lower.match(/(\d+)\s*seconds?/)?.[1] ?? "60";
    return { kind: "error", key: "authEmailCooldown", vars: { seconds } };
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

  if (lower.includes("enter an email first") || lower.includes("enter your email")) {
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
