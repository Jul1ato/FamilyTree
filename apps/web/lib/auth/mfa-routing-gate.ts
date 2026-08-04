import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeTokenClaims } from "@/lib/auth/mfa-stepup";

// "Should this page bounce the user to /login/mfa?" — the routing
// question, asked on every tree page load, and therefore the one place
// where being both correct and cheap actually matters.
//
// The obvious call, db.auth.mfa.getAuthenticatorAssuranceLevel(), is
// cheap and wrong: it derives "does this account have a factor" from the
// copy of user.factors that rides inside the session cookie. Someone who
// knows the password can sign in, get an AAL1 session, edit that field to
// [] in their own cookie jar, and walk past every one of these redirects.
// For tree content that is the whole ballgame — person edits are not
// privileged actions and have no gate of their own — so the routing check
// IS the boundary here, not just a nicety.
//
// The obvious fix, requireMfaStepUp(), is correct and expensive: it calls
// auth.getUser(), a GoTrue round trip, on a path that lib/supabase/
// middleware.ts deliberately skips session refresh for precisely to avoid
// ~50-150ms per navigation.
//
// So this asks the two sources that are already in the request:
//
//   1. The `aal` claim of the session's own access token. Read locally
//      and NOT signature-checked here — which is safe for this use
//      because the very same token drives every PostgREST query in the
//      request: a token the server would reject fails those instead, and
//      the only thing this shortcut can do is SKIP work. It cannot grant
//      anything. (A future caller passing some other token would inherit
//      a real bypass; don't.) That is the steady state for every enrolled
//      user, and it short-circuits with no network call at all.
//
//   2. Otherwise, Postgres — via mfa_satisfied() from migration 0051,
//      which reads auth.mfa_factors server-side under the JWT PostgREST
//      has already validated. It is a DB round trip on the same
//      connection the page's other queries use. Both callers put it in
//      the same Promise.all as their membership query, so the added
//      wall-clock is ~0 rather than a serial auth call — keep it that
//      way if you add a third.
//
// Falls back to the cookie-local answer if the RPC is unavailable (the
// window between deploying this and applying 0051): no worse than the
// behaviour it replaces, and never a hard failure on a page load.

export type RoutingGate =
  | { challenge: false }
  | { challenge: true; reason: "aal2_required" };

export async function needsMfaChallenge(
  db: SupabaseClient,
  accessToken: string | null | undefined
): Promise<RoutingGate> {
  if (decodeTokenClaims(accessToken ?? "")?.aal === "aal2") {
    return { challenge: false };
  }

  const { data, error } = await db.rpc("mfa_satisfied");
  if (!error && typeof data === "boolean") {
    return data ? { challenge: false } : { challenge: true, reason: "aal2_required" };
  }

  // 0051 not applied yet, or the RPC failed. Fall back to the local
  // answer rather than blocking a page load — and never redirect on a
  // failure we can't explain, because /login/mfa would find nothing to
  // challenge and bounce the user straight back here, forever.
  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  return aal && aal.currentLevel !== aal.nextLevel
    ? { challenge: true, reason: "aal2_required" }
    : { challenge: false };
}
