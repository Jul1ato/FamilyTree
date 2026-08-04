import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeAppPath } from "@/lib/auth/safe-path";
import type { TranslationFn } from "@/lib/i18n/translations";

// MFA gate for privileged (owner/admin) mutations.
//
// Two-factor is OPTIONAL: an account with no enrolled factor is let
// through unchanged, so enabling 2FA is never a prerequisite for managing
// your own tree. The gate only bites once you have a factor — at which
// point a privileged action must actually be backed by it, so an attacker
// holding a stolen session cookie can't sidestep the 2FA you turned on.
//
//   requireMfaStepUp(db)                → if a factor exists, the session
//     must be AAL2 (the tree layout already forces the step-up after
//     sign-in when a factor exists).
//
//   requireMfaStepUp(db, {fresh: true}) → additionally, the second-factor
//     verification must be recent — destructive actions (member removal,
//     role changes, trash purge, opening a medical document) demand a
//     re-verify at /login/mfa?force=1 if the last one is older than 15
//     minutes.
//
// Failures carry a `reason` and, where re-verifying can actually fix it,
// a `redirectTo` the caller can render as a link. Pass `next` so that
// link comes back to the page the user was on.
//
// ─── Why this doesn't call getAuthenticatorAssuranceLevel() ───────────
//
// Because that helper answers from the cookie, and the cookie is exactly
// what the attacker in this threat model already has.
//
// `getAuthenticatorAssuranceLevel()` decodes the access token WITHOUT
// checking its signature and computes `nextLevel` from
// `session.user.factors` — a field that lives, in plaintext, inside the
// same `sb-*-auth-token` cookie. @supabase/ssr hands that JSON back
// verbatim; nothing re-reads the user from the server. So someone with
// the cookie value could keep the genuine, unexpired tokens, edit
// `user.factors` to `[]`, and this gate would compute nextLevel 'aal1'
// and wave them through — every time, for every caller. No signature
// forgery required.
//
// So the two questions are asked of sources that can't be edited from a
// browser:
//
//   "does this account have a factor?"  → auth.getUser(token), a real
//      round trip to GoTrue that returns the server's own factor list.
//   "was a factor used, and when?"      → the `aal`/`amr` claims of the
//      access token that getUser() just validated. Those are signed;
//      minting an `aal2` token needs the project's JWT secret.
//
// Fails closed: if either lookup errors, the mutation is blocked.

const FRESH_WINDOW_S = 15 * 60;
/** Tolerated clock difference between this server and GoTrue. */
const MAX_CLOCK_SKEW_S = 2 * 60;

/**
 * AMR method strings that count as a genuine second factor.
 *
 * GoTrue writes `mfa/<type>` for a factor verification; older releases
 * wrote a bare `totp`. Getting this wrong is a lockout, not a soft
 * failure: filtering on `"totp"` alone (as this file used to) means a
 * user whose only factor is a security key can never satisfy `fresh` and
 * is permanently blocked from destructive actions.
 *
 * Bare `webauthn`/`phone` are deliberately absent. auth-js's own method
 * list spells the second-factor forms `mfa/totp`, `mfa/phone`,
 * `mfa/webauthn`; a bare `webauthn` would be a *primary* passwordless
 * passkey sign-in, which must never satisfy a second-factor check.
 * `password`, `otp`, `oauth` and `recovery` are absent for the same
 * reason — they are how you get to AAL1.
 */
const SECOND_FACTOR_METHODS = new Set([
  "totp",
  "mfa/totp",
  "mfa/phone",
  "mfa/webauthn",
]);

export type MfaStepUpFailureReason =
  /** A lookup failed — we don't know, so we say no. */
  | "lookup_failed"
  /** A factor exists and the session hasn't been elevated to AAL2. */
  | "aal2_required"
  /** AAL2, but the verification is older than the freshness window. */
  | "stale";

export type MfaStepUpResult =
  | { ok: true }
  | {
      ok: false;
      error: "mfa_verify";
      reason: MfaStepUpFailureReason;
      message: string;
      /** Where to send the user to fix it. Absent for `lookup_failed`. */
      redirectTo?: string;
    };

/**
 * Localized copy for the three failures. Falls back to English rather
 * than throwing: this runs inside server actions and a route handler, and
 * a missing cookie store must not turn a 2FA prompt into a 500.
 */
async function stepUpMessages(): Promise<TranslationFn> {
  const { getTSafe } = await import("@/lib/i18n/server");
  return getTSafe();
}

/**
 * `/login/mfa?force=1` re-challenges even an already-AAL2 session, which
 * is exactly what a stale verification needs. `next` is sanitized here as
 * well as on the page itself — this string is handed to a client
 * component and rendered as a link, so it must never be able to carry an
 * off-site destination.
 */
function reverifyPath(next: string | undefined): string {
  const dest = sanitizeAppPath(next ?? "/trees");
  return `/login/mfa?force=1&next=${encodeURIComponent(dest)}`;
}

type TokenClaims = { aal?: unknown; amr?: unknown };

/**
 * Read the payload of an access token the caller has ALREADY validated
 * with getUser(). No signature check here and none needed: an invalid
 * token never reaches this function.
 *
 * Exported for tests — the JWT payload is base64url of attacker-adjacent
 * JSON, so "never throws, whatever the input" is a property worth
 * pinning down.
 */
export function decodeTokenClaims(token: string): TokenClaims | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const json = Buffer.from(padded, "base64").toString("utf8");
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as TokenClaims;
  } catch {
    return null;
  }
}

/**
 * The most recent second-factor verification recorded in `amr`, in epoch
 * seconds — 0 when there is none.
 *
 * The list is typed loosely by the SDK and comes off a JWT, so treat it
 * as untrusted shape. A string entry (some GoTrue versions emit a plain
 * method name) has no timestamp we can trust, so it contributes nothing
 * and the caller reports "stale" — never a silent "verified at epoch 0".
 */
function lastSecondFactorAt(amr: unknown): number {
  if (!Array.isArray(amr)) return 0;
  return amr.reduce<number>((max, entry) => {
    const method =
      typeof entry === "string"
        ? entry
        : typeof (entry as { method?: unknown })?.method === "string"
          ? (entry as { method: string }).method
          : null;
    if (!method || !SECOND_FACTOR_METHODS.has(method)) return max;
    const timestamp =
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { timestamp?: unknown }).timestamp === "number"
        ? (entry as { timestamp: number }).timestamp
        : 0;
    return Math.max(max, timestamp);
  }, 0);
}

export async function requireMfaStepUp(
  db: SupabaseClient,
  opts: { fresh?: boolean; next?: string } = {}
): Promise<MfaStepUpResult> {
  const fail = async (
    reason: MfaStepUpFailureReason,
    messageKey: "mfaStepUpUnavailable" | "mfaStepUpRequired" | "mfaStepUpStale"
  ): Promise<MfaStepUpResult> => {
    const t = await stepUpMessages();
    return {
      ok: false,
      error: "mfa_verify",
      reason,
      message: t(messageKey),
      // A failed lookup gets no link: sending someone to a challenge
      // whose result we can't evaluate would just loop them.
      ...(reason === "lookup_failed"
        ? {}
        : { redirectTo: reverifyPath(opts.next) }),
    };
  };

  const {
    data: { session },
  } = await db.auth.getSession();
  const token = session?.access_token;
  if (!token) return fail("lookup_failed", "mfaStepUpUnavailable");

  // Validates the token against GoTrue and returns the server's own copy
  // of the user — including the factor list, which is the part a cookie
  // holder must not be able to rewrite.
  const { data: userData, error: userError } = await db.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user) return fail("lookup_failed", "mfaStepUpUnavailable");

  const claims = decodeTokenClaims(token);
  const aal = typeof claims?.aal === "string" ? claims.aal : "aal1";
  const hasVerifiedFactor = (user.factors ?? []).some(
    (f) => f.status === "verified"
  );

  // 2FA is optional: no verified factor, nothing to step up to, pass.
  //
  // Deliberately NOT `&& aal !== "aal2"`. That extra condition looked like
  // free defence-in-depth and was a lockout. Removing your last factor
  // does not re-issue the session, and GoTrue keeps `aal` across
  // refreshes — so for the rest of that session you are AAL2 with no
  // factors. Under the old condition such a session fell through to the
  // freshness check, where the `amr` timestamp can never move again,
  // and after fifteen minutes every gated action was permanently stale
  // with a re-verify link that had nothing to challenge.
  //
  // What that condition was guarding against — a factor list that comes
  // back empty when it shouldn't — is speculative; this lockout was
  // certain. And an attacker cannot reach the state deliberately:
  // removing the last factor itself requires a fresh step-up.
  if (!hasVerifiedFactor) {
    return { ok: true };
  }

  if (aal !== "aal2") {
    return fail("aal2_required", "mfaStepUpRequired");
  }

  if (opts.fresh) {
    const lastAt = lastSecondFactorAt(claims?.amr);
    const age = Date.now() / 1000 - lastAt;
    // Bounded on BOTH sides. A timestamp in the future — GoTrue clock
    // skew, or a switch to milliseconds — makes `age` hugely negative,
    // and a one-sided `age > FRESH_WINDOW_S` would then pass forever,
    // silently disabling the freshness rule on every destructive action
    // and on medical documents. A little skew is normal; a lot is a
    // reason to ask for the factor again, which is the safe direction.
    if (!lastAt || age > FRESH_WINDOW_S || age < -MAX_CLOCK_SKEW_S) {
      return fail("stale", "mfaStepUpStale");
    }
  }

  return { ok: true };
}
