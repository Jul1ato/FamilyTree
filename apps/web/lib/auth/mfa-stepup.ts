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
//   requireMfaStepUp(db)                → if a factor exists, this
//     session must have proven it (the tree layout already forces the
//     step-up after sign-in when a factor exists).
//
//   requireMfaStepUp(db, {fresh: true}) → additionally, that proof must
//     be recent — destructive actions (member removal, role changes,
//     trash purge, opening a medical document) demand a re-verify at
//     /login/mfa?force=1 if the last one is older than 15 minutes.
//
// "A factor" means one of two things, and they are proven differently:
//
//   TOTP  — a native Supabase factor. Verifying it elevates the session,
//           and the signed `aal` claim says so.
//   A key — a WebAuthn credential in our own tables, because hosted
//           Supabase refuses to enable WebAuthn MFA (0056). GoTrue never
//           learns about it, so `aal` stays at aal1 for a key-only
//           account FOREVER; the proof is a session verification row
//           that Postgres reports through mfa_gate_state().
//
// Which is why "satisfied" below is `aal2 OR session-verified` rather
// than an aal2 check. Treating aal2 as the only route would lock a
// key-only user out of every gated action permanently — including
// removing the key, the one thing that would fix it.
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

type TokenClaims = { aal?: unknown; amr?: unknown; session_id?: unknown };

/**
 * The `session_id` claim: GoTrue's own id for this sign-in
 * (= auth.sessions.id), stable across token refreshes and unforgeable
 * without the project's JWT secret.
 *
 * It is what a WebAuthn verification is bound to (0056), so it must only
 * ever be read from a token the caller has already validated — never
 * from an argument. Shape-checked as a uuid here so a junk claim can
 * never reach a `::uuid` cast in SQL.
 */
export function sessionIdFromToken(token: string): string | null {
  const raw = decodeTokenClaims(token)?.session_id;
  if (typeof raw !== "string") return null;
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
    raw
  )
    ? raw
    : null;
}

/**
 * What Postgres knows about this session's second factor, via
 * mfa_gate_state() (0056). One round trip, run in parallel with the
 * getUser() call below so the gate costs no more wall-clock than before.
 *
 * Every failure — RPC missing because 0056 isn't applied yet, a network
 * blip, an unexpected payload — degrades to "no key, never verified",
 * which is exactly the behaviour that existed before this feature. It
 * cannot grant anything; it can only fail to mention a key.
 */
type GateState = {
  hasCustomCredential: boolean;
  sessionVerifiedAt: number | null;
  sessionVerifiedMethod: string | null;
};

const NO_GATE_STATE: GateState = {
  hasCustomCredential: false,
  sessionVerifiedAt: null,
  sessionVerifiedMethod: null,
};

function parseGateState(data: unknown): GateState | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  const at = row.session_verified_at;
  // PostgREST hands a bigint back as a string.
  const seconds =
    typeof at === "number" ? at : typeof at === "string" ? Number(at) : NaN;
  return {
    hasCustomCredential: row.has_custom_credential === true,
    sessionVerifiedAt: Number.isFinite(seconds) ? seconds : null,
    sessionVerifiedMethod:
      typeof row.session_verified_method === "string"
        ? row.session_verified_method
        : null,
  };
}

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

  // Two independent lookups, so they ride together rather than in
  // series: GoTrue validates the token and returns the server's own copy
  // of the user (including the factor list, which is the part a cookie
  // holder must not be able to rewrite), while Postgres answers what it
  // knows about security keys for this session.
  const [
    { data: userData, error: userError },
    { data: gateData, error: gateError },
  ] = await Promise.all([db.auth.getUser(token), db.rpc("mfa_gate_state")]);
  const user = userData?.user;
  if (userError || !user) return fail("lookup_failed", "mfaStepUpUnavailable");

  const claims = decodeTokenClaims(token);
  const aal = typeof claims?.aal === "string" ? claims.aal : "aal1";
  // "The function isn't there" is not the same as "I couldn't ask".
  //
  // mfa_gate_state() only exists from 0056 — and if 0056 has not been
  // applied then neither has webauthn_credentials, so NOBODY can hold a
  // security key and "no custom credential" is simply true. Failing
  // closed on that would block every gated action for every account,
  // including the majority who have no second factor at all and no way
  // to acquire one, on any environment where the code is ahead of the
  // migration. A real error still fails closed, below.
  const gateAbsent =
    !!gateError && ["PGRST202", "42883", "PGRST205", "42P01"].includes(
      (gateError as { code?: string }).code ?? ""
    );
  const parsed = gateError
    ? gateAbsent
      ? NO_GATE_STATE
      : null
    : parseGateState(gateData);
  const gate = parsed ?? NO_GATE_STATE;

  // A security key is a verified factor too — it just isn't one GoTrue
  // has ever heard of, because hosted Supabase refuses to enrol them
  // (0056). Counting only the native list here would mean enrolling a key
  // armed the database gate while leaving every action gate wide open.
  const hasVerifiedFactor =
    (user.factors ?? []).some((f) => f.status === "verified") ||
    gate.hasCustomCredential;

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
    // …unless we never actually heard back about security keys. "No
    // factor" is the one answer that GRANTS rather than denies, so it
    // must not be reached by assuming the half of the picture we failed
    // to read. For a key-only account the RPC is the ONLY evidence a
    // factor exists — degrading to "no key" there would hand a
    // password-only session every gate in the project, including the one
    // guarding removal of that very key.
    //
    // Native-factor accounts are unaffected: their evidence came from
    // getUser(), so they never reach this branch.
    if (!parsed) return fail("lookup_failed", "mfaStepUpUnavailable");
    return { ok: true };
  }

  // Two ways to have proven it, and a key-only account can only ever use
  // the second: GoTrue never sees our credentials, so its `aal` claim
  // stays at aal1 for that user forever. Treating aal2 as the sole route
  // would lock them out of every gated action permanently — including
  // removing the key, which is the one thing that would fix it.
  if (aal !== "aal2" && gate.sessionVerifiedAt === null) {
    return fail("aal2_required", "mfaStepUpRequired");
  }

  if (opts.fresh) {
    // A 'register' row says this session enrolled a key, which is enough
    // to keep browsing but is NOT a challenge. Counting it here would let
    // a stale session buy itself fifteen fresh minutes by enrolling a key
    // — enrolment only needs a non-fresh step-up — and then use them to
    // strip the account's real factors.
    const keyAt =
      gate.sessionVerifiedMethod === "webauthn" ? (gate.sessionVerifiedAt ?? 0) : 0;
    const lastAt = Math.max(lastSecondFactorAt(claims?.amr), keyAt);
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
