import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// MFA gate for privileged (owner/admin) mutations.
//
// Two-factor is OPTIONAL: an account with no enrolled TOTP factor is let
// through unchanged, so enabling 2FA is never a prerequisite for managing
// your own tree. The gate only bites once you have a factor — at which
// point a privileged action must actually be backed by it, so an attacker
// holding a stolen session cookie can't sidestep the 2FA you turned on.
//
//   requireMfaStepUp(db)                → if a factor exists, the session
//     must be AAL2 (the tree layout already forces the step-up after
//     sign-in when a factor exists).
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
  | { ok: false; error: "mfa_verify"; message: string };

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

  // No verified TOTP factor on the account — 2FA is optional, so there is
  // nothing to step up to. Supabase reports nextLevel 'aal1' in that case.
  if (aal.nextLevel !== "aal2") {
    return { ok: true };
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
