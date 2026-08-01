import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// MFA gate for privileged (owner/admin) mutations. Two strengths:
//
//   requireMfaStepUp(db)                → the account must have a verified
//     TOTP factor and the session must be AAL2 (the tree layout already
//     forces the step-up after sign-in when a factor exists).
//
//   requireMfaStepUp(db, {fresh: true}) → additionally, the TOTP
//     verification must be recent — destructive actions (member removal,
//     role changes, trash purge) demand a re-verify at /login/mfa?force=1
//     if the last one is older than 15 minutes.
//
// Fails closed: if the AAL lookup errors, the mutation is blocked.

const FRESH_WINDOW_S = 15 * 60;

export type MfaStepUpResult =
  | { ok: true }
  | { ok: false; error: "mfa_enroll" | "mfa_verify"; message: string };

export async function requireMfaStepUp(
  db: SupabaseClient,
  opts: { fresh?: boolean } = {}
): Promise<MfaStepUpResult> {
  const { data: aal, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !aal) {
    return {
      ok: false,
      error: "mfa_verify",
      message: "Could not verify your two-factor status. Try again.",
    };
  }

  if (aal.nextLevel !== "aal2") {
    return {
      ok: false,
      error: "mfa_enroll",
      message:
        "This action requires two-factor authentication. Enable it under Account → Two-factor authentication first.",
    };
  }

  if (aal.currentLevel !== "aal2") {
    return {
      ok: false,
      error: "mfa_verify",
      message: "Verify your two-factor code first, then try again.",
    };
  }

  if (opts.fresh) {
    const methods = (aal.currentAuthenticationMethods ?? []) as Array<{
      method: string;
      timestamp: number;
    }>;
    const lastTotp = methods
      .filter((m) => m.method === "totp")
      .reduce((max, m) => Math.max(max, m.timestamp ?? 0), 0);
    if (!lastTotp || Date.now() / 1000 - lastTotp > FRESH_WINDOW_S) {
      return {
        ok: false,
        error: "mfa_verify",
        message:
          "For this action, re-enter your two-factor code (Account menu → Verify 2FA) and try again.",
      };
    }
  }

  return { ok: true };
}
