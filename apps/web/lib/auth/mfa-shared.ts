import "server-only";
import { limitByIp, mfaVerifyRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";

// Helpers shared by the two MFA server-action files.
//
// They live here rather than in either of them because a "use server"
// module may only export async functions — so `MfaFactor`, and any helper
// both files need, cannot be exported from mfa-actions.ts without
// becoming a server action in its own right (i.e. a client-callable
// endpoint). Nothing in this file is exported to the browser.

import type { MfaFactor, MfaFactorType } from "@/lib/auth/mfa-types";

export type { MfaFactor, MfaFactorSource, MfaFactorType } from "@/lib/auth/mfa-types";

/**
 * Best-effort write to auth_events_audit. Resolves the acting user
 * itself when the caller doesn't already have one (the caller may have
 * just unenrolled the factor). Never throws.
 */
export async function auditMfa(
  event: "mfa_enrolled" | "mfa_unenrolled" | "mfa_challenge_failed",
  metadata: Record<string, unknown>,
  knownUserId?: string
): Promise<void> {
  const [{ recordAuthEvent }, { headers }] = await Promise.all([
    import("@/lib/audit/auth-events"),
    import("next/headers"),
  ]);
  let userId = knownUserId ?? null;
  if (!userId) {
    const { createSupabaseServerClient } = await import("@/lib/supabase/server");
    const db = await createSupabaseServerClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    userId = user?.id ?? null;
  }
  await recordAuthEvent({
    event,
    userId,
    headers: await headers(),
    metadata,
  });
}

/**
 * A second factor was successfully verified. Recorded as login_success
 * because that is what it is from the account's point of view — and
 * because without it, MFA accounts wrote no login row at all: the login
 * page redirects to /login/mfa before it gets to its own audit call.
 */
export async function auditSecondFactorLogin(
  via: "mfa_totp" | "mfa_webauthn",
  user: { id: string; email?: string | null }
): Promise<void> {
  const [{ recordAuthEvent }, { headers }] = await Promise.all([
    import("@/lib/audit/auth-events"),
    import("next/headers"),
  ]);
  await recordAuthEvent({
    event: "login_success",
    userId: user.id,
    // login/page.tsx records the email on the non-MFA path; without it
    // here the trail would carry it for some sign-ins and not others.
    email: user.email ?? null,
    headers: await headers(),
    metadata: { via },
  });
}

/**
 * The signed `aal` claim of the session's own access token. Signed, so it
 * cannot be forged the way the cookie's `user.factors` copy can — and
 * local, so this costs no round trip.
 */
export async function sessionIsAal2(db: {
  auth: {
    getSession: () => Promise<{ data: { session: { access_token: string } | null } }>;
  };
}): Promise<boolean> {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session?.access_token) return false;
  const { decodeTokenClaims } = await import("@/lib/auth/mfa-stepup");
  return decodeTokenClaims(session.access_token)?.aal === "aal2";
}

/**
 * Per-account AND per-IP. Per-account alone is a denial-of-service the
 * wrong way round: someone who knows the password can sign in to aal1 and
 * burn the account's ten-a-minute budget on wrong codes forever, locking
 * the real owner out of their own second factor. Every other sensitive
 * limiter in this codebase pairs the two the same way.
 */
export async function mfaVerifyAllowed(userId: string): Promise<boolean> {
  const { headers } = await import("next/headers");
  const ip = getClientIp(await headers());
  const [byUser, byIp] = await Promise.all([
    mfaVerifyRateLimit.limit(userId),
    limitByIp(mfaVerifyRateLimit, ip),
  ]);
  return byUser.success && byIp.success;
}

/** A native GoTrue factor as the account page wants it. */
export function toFactor(f: {
  id: string;
  factor_type: string;
  status: string;
  friendly_name?: string | null;
  created_at: string;
}): MfaFactor {
  return {
    id: f.id,
    factorType: f.factor_type as MfaFactorType,
    status: f.status as MfaFactor["status"],
    friendlyName: f.friendly_name ?? null,
    createdAt: f.created_at,
    source: "supabase",
  };
}

/** A WebAuthn credential row as the same list. Always verified: a row
 *  only exists once a ceremony completed, so there is no draft state. */
export function credentialToFactor(c: {
  id: string;
  friendlyName: string | null;
  createdAt: string;
}): MfaFactor {
  return {
    id: c.id,
    factorType: "webauthn",
    status: "verified",
    friendlyName: c.friendlyName,
    createdAt: c.createdAt,
    source: "local",
  };
}

/**
 * Every second factor this account holds, from both stores, plus the raw
 * credential rows for callers that need more than the list view.
 *
 * The merge is not cosmetic. `canEnrollAnotherFactor` and
 * `isLastVerifiedFactor` decide whether removing something turns 2FA off;
 * shown only the native list they would call a security key "no factor"
 * and let the last real protection be removed without so much as a
 * warning.
 */
export async function loadAllFactors(
  db: {
    auth: {
      mfa: {
        listFactors: () => Promise<{
          data: {
            all: {
              id: string;
              factor_type: string;
              status: string;
              friendly_name?: string | null;
              created_at: string;
            }[];
          } | null;
        }>;
      };
    };
  },
  userId: string
): Promise<{
  factors: MfaFactor[];
  credentials: Awaited<ReturnType<typeof import("@/lib/webauthn/server").listCredentials>>;
}> {
  const { listCredentials } = await import("@/lib/webauthn/server");
  const [native, credentials] = await Promise.all([
    db.auth.mfa.listFactors(),
    listCredentials(userId),
  ]);
  return {
    factors: [
      ...(native.data?.all ?? []).map(toFactor),
      ...credentials.map((c) =>
        credentialToFactor({
          id: c.id,
          friendlyName: c.friendlyName,
          createdAt: c.createdAt,
        })
      ),
    ],
    credentials,
  };
}
