"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { sanitizeAppPath } from "@/lib/auth/safe-path";

export type ResetResult =
  | { ok: true }
  | {
      ok: false;
      message: string;
      /** Set when the block is 2FA: send the browser here to fix it. */
      redirectTo?: string;
    };

export async function applyResetPassword(
  newPassword: string,
  next = "/trees"
): Promise<ResetResult> {
  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  }

  // Reject known-breached passwords (see lib/auth/pwned-password.ts).
  // Fails open if HIBP is unreachable.
  const { rejectIfPwned } = await import("@/lib/auth/pwned-password");
  const pwnedMessage = await rejectIfPwned(newPassword);
  if (pwnedMessage) {
    return { ok: false, message: pwnedMessage };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      message: "Your reset session has expired. Request a new link.",
    };
  }

  // Whoever holds the mailbox can get a reset link, and this page then
  // sets a new password on the account — so without this check, taking
  // over the email address is enough to walk straight past a security
  // key. Anyone with a verified factor has to prove it before the reset
  // applies. The recovery session is an ordinary session, so /login/mfa
  // can challenge it and send them back here at AAL2.
  //
  // Deliberately factor-conditional: relatives with no 2FA are unaffected
  // and can still reset their password from an email link alone. And
  // deliberately routed through requireMfaStepUp rather than reading the
  // factor list here: that helper asks the server, not the cookie, and it
  // fails CLOSED. An inline `(factorList?.all ?? []).some(...)` would
  // treat "the lookup errored" as "this account has no factors" and drop
  // the whole requirement — in the one flow where mailbox compromise is
  // the stated threat.
  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const mfa = await requireMfaStepUp(db as unknown as SupabaseClient, {
    // Back to this form, carrying the caller's own destination so the
    // 2FA round trip doesn't quietly downgrade where they were headed.
    next: `/auth/reset?next=${encodeURIComponent(sanitizeAppPath(next))}`,
  });
  if (!mfa.ok) {
    return { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
  }

  const { error } = await db.auth.updateUser({ password: newPassword });
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true };
}
