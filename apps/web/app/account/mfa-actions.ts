"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTSafe } from "@/lib/i18n/server";
import {
  MAX_VERIFIED_FACTORS,
  canEnrollAnotherFactor,
  cleanFriendlyName,
  isLastVerifiedFactor,
  uniqueFriendlyName,
} from "@/lib/auth/mfa-policy";
import {
  limitByIp,
  mfaEnrollRateLimit,
  mfaUnenrollRateLimit,
  mfaVerifyRateLimit,
} from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";

// ─── 2FA / MFA ───────────────────────────────────────────────────────
//
// Two kinds of second factor, both native Supabase MFA factors so both
// elevate the session to AAL2 (which is what every gate in the app —
// and, from 0051, the database itself — actually checks):
//
//   totp     — authenticator app. Enrolled server-side:
//              enroll() → challenge() → verify(code).
//   webauthn — security key, Touch ID, Face ID, Windows Hello. The
//              ceremony can only run in the browser (it needs
//              navigator.credentials), so the client drives
//              auth.mfa.webauthn.register()/authenticate() against the
//              shared cookie session and the server actions here bracket
//              it: a pre-flight before, an audit-and-confirm after.
//
// Unverified drafts linger if the user navigates away mid-flow, so we
// sweep them — per factor type, so starting a TOTP enrollment never
// clears a half-finished key.

export type MfaFactorType = "totp" | "phone" | "webauthn";

export type MfaFactor = {
  id: string;
  factorType: MfaFactorType;
  status: "verified" | "unverified";
  friendlyName: string | null;
  createdAt: string;
};

/**
 * Best-effort write to auth_events_audit. Resolves the acting user
 * itself when the caller doesn't already have one (the caller may have
 * just unenrolled the factor). Never throws.
 */
async function auditMfa(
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
async function auditSecondFactorLogin(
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
async function sessionIsAal2(db: {
  auth: { getSession: () => Promise<{ data: { session: { access_token: string } | null } }> };
}): Promise<boolean> {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session?.access_token) return false;
  const { decodeTokenClaims } = await import("@/lib/auth/mfa-stepup");
  return decodeTokenClaims(session.access_token)?.aal === "aal2";
}

function toFactor(f: {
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
  };
}

export async function listMfaFactors(): Promise<MfaFactor[]> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.auth.mfa.listFactors();
  if (error || !data) return [];
  // Every factor type, verified and draft alike — the account page shows
  // one row per method and the policy helpers need the full picture to
  // decide "is this the last one".
  return data.all.map(toFactor);
}

/**
 * Per-account AND per-IP. Per-account alone is a denial-of-service the
 * wrong way round: someone who knows the password can sign in to aal1 and
 * burn the account's ten-a-minute budget on wrong codes forever, locking
 * the real owner out of their own second factor. Every other sensitive
 * limiter in this codebase pairs the two the same way.
 */
async function mfaVerifyAllowed(userId: string): Promise<boolean> {
  const { headers } = await import("next/headers");
  const ip = getClientIp(await headers());
  const [byUser, byIp] = await Promise.all([
    mfaVerifyRateLimit.limit(userId),
    limitByIp(mfaVerifyRateLimit, ip),
  ]);
  return byUser.success && byIp.success;
}

/**
 * Adding a factor to an account that already has one is itself a
 * privileged act, and GoTrue refuses it from an AAL1 session anyway — but
 * it refuses with a raw API string and no way forward. Asking first turns
 * that into the same "Verify 2FA →" link every other gate offers, on the
 * flow this whole feature is built around.
 *
 * Non-fresh: enrolling a backup key ten minutes into a session is normal,
 * and demanding a re-verify to add MORE protection would be perverse.
 */
async function requireEnrollmentStepUp(
  db: SupabaseClient
): Promise<{ ok: true } | { ok: false; message: string; redirectTo?: string }> {
  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const mfa = await requireMfaStepUp(db, { next: "/account" });
  return mfa.ok
    ? { ok: true }
    : { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
}

async function currentUserId(): Promise<string | null> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  return user?.id ?? null;
}

export type MfaEnrollResult =
  | {
      ok: true;
      factorId: string;
      /** otpauth:// URI — rendered to a QR client-side (never injected as HTML). */
      totpUri: string;
      secret: string;
    }
  | { ok: false; message: string; redirectTo?: string };

export async function mfaStartEnrollment(): Promise<MfaEnrollResult> {
  const db = await createSupabaseServerClient();
  const t = await getTSafe();
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: t("twoFactorNotSignedIn") };

  const stepUp = await requireEnrollmentStepUp(db as unknown as SupabaseClient);
  if (!stepUp.ok) return stepUp;

  const { success } = await mfaEnrollRateLimit.limit(userId);
  if (!success) {
    return { ok: false, message: t("twoFactorTooManyAttempts") };
  }

  // Drop any half-finished drafts from previous attempts so the user
  // doesn't accumulate orphan factors. Scoped to TOTP: a webauthn draft
  // belongs to a ceremony that may still be on screen.
  const existing = await db.auth.mfa.listFactors();
  const factors = existing.data?.all.map(toFactor) ?? [];
  if (!canEnrollAnotherFactor(factors)) {
    return {
      ok: false,
      message: t("twoFactorMaxReached", { max: MAX_VERIFIED_FACTORS }),
    };
  }
  const swept = new Set<string>();
  for (const f of factors) {
    if (f.factorType === "totp" && f.status === "unverified") {
      await db.auth.mfa.unenroll({ factorId: f.id });
      swept.add(f.id);
    }
  }

  const { data, error } = await db.auth.mfa.enroll({
    factorType: "totp",
    // Unique, not just date-stamped: GoTrue rejects a duplicate friendly
    // name outright, so a second authenticator app added the same day
    // used to fail with a raw API error. Names freed by the sweep above
    // are available again, so re-running an abandoned enrollment reuses
    // its name instead of drifting to "(2)", "(3)"…
    friendlyName: uniqueFriendlyName(
      `Authenticator (${new Date().toISOString().slice(0, 10)})`,
      factors.filter((f) => !swept.has(f.id)).map((f) => f.friendlyName)
    ),
  });
  if (error || !data) {
    return { ok: false, message: error?.message ?? "Could not start enrollment." };
  }
  return {
    ok: true,
    factorId: data.id,
    // Deliberately NOT data.totp.qr_code: that is an SVG string that would
    // have to be injected via dangerouslySetInnerHTML. The client renders
    // this URI to a QR canvas instead, so no remote markup reaches the DOM.
    totpUri: data.totp.uri,
    secret: data.totp.secret,
  };
}

export type MfaVerifyResult =
  | { ok: true }
  | { ok: false; message: string };

export async function mfaConfirmEnrollment(
  factorId: string,
  code: string
): Promise<MfaVerifyResult> {
  const t = await getTSafe();
  const cleaned = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(cleaned)) {
    return { ok: false, message: t("twoFactorBadCode") };
  }
  const db = await createSupabaseServerClient();
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: t("twoFactorNotSignedIn") };

  if (!(await mfaVerifyAllowed(userId))) {
    return { ok: false, message: t("twoFactorTooManyAttempts") };
  }

  // Only a DRAFT can be confirmed. GoTrue will happily challenge and
  // verify an ALREADY-verified factor, which would make this a third
  // route to AAL2 — one that writes an `mfa_enrolled` row and never a
  // `login_success`, defeating the audit invariant mfaVerifyChallenge is
  // built around, and letting any aal2 session mint arbitrary enrollment
  // rows in the trail the recovery runbook tells the owner to trust.
  const { data: before } = await db.auth.mfa.listFactors();
  const draft = (before?.all ?? [])
    .map(toFactor)
    .find((f) => f.id === factorId && f.status === "unverified");
  if (!draft) {
    return { ok: false, message: t("twoFactorMethodNotFound") };
  }

  const challenge = await db.auth.mfa.challenge({ factorId });
  if (challenge.error || !challenge.data) {
    return { ok: false, message: challenge.error?.message ?? "Could not start challenge." };
  }
  const verify = await db.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: cleaned,
  });
  if (verify.error) {
    // GoTrue's text here is English ("Invalid TOTP code entered"), and a
    // mistyped code is the single most likely thing to happen on this
    // screen — not a place to fall back to the API's own wording.
    console.warn("[mfa] enrollment verify failed", verify.error.message);
    return { ok: false, message: t("twoFactorBadCode") };
  }
  await auditMfa(
    "mfa_enrolled",
    { factorId, factorType: draft.factorType },
    userId
  );
  revalidatePath("/account");
  return { ok: true };
}

// ─── WebAuthn enrollment (security keys, Touch ID, Windows Hello) ─────
//
// register() on the browser client does enroll + challenge + verify in
// one call, so the two actions here are the bookends: everything the
// server must decide BEFORE the ceremony (may they add one? clear stale
// drafts, throttle) and everything it must record AFTER (which factor
// actually landed, audit row, cache).

export type MfaPrepareWebauthnResult =
  | { ok: true; friendlyName: string }
  | { ok: false; message: string; redirectTo?: string };

export async function mfaPrepareWebauthnEnrollment(
  rawName: string
): Promise<MfaPrepareWebauthnResult> {
  const db = await createSupabaseServerClient();
  const t = await getTSafe();
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: t("twoFactorNotSignedIn") };

  const stepUp = await requireEnrollmentStepUp(db as unknown as SupabaseClient);
  if (!stepUp.ok) return stepUp;

  const { success } = await mfaEnrollRateLimit.limit(userId);
  if (!success) return { ok: false, message: t("twoFactorTooManyAttempts") };

  const existing = await db.auth.mfa.listFactors();
  const factors = existing.data?.all.map(toFactor) ?? [];
  if (!canEnrollAnotherFactor(factors)) {
    return {
      ok: false,
      message: t("twoFactorMaxReached", { max: MAX_VERIFIED_FACTORS }),
    };
  }

  // Abandoned ceremonies leave unverified webauthn factors behind. Sweep
  // only the STALE ones: a draft created seconds ago probably belongs to
  // a ceremony still on screen in another tab, and removing it frees its
  // name — which is the dangerous part. auth-js responds to a duplicate
  // friendly name by unenrolling the *verified* factor that holds it
  // (lib/webauthn.js, the enroll-failure cleanup), so a name collision
  // between two tabs doesn't fail, it deletes an enrolled security key.
  // Leaving fresh drafts in place keeps their names in `taken` below.
  const STALE_DRAFT_MS = 10 * 60 * 1000;
  for (const f of factors) {
    if (f.factorType !== "webauthn" || f.status !== "unverified") continue;
    const age = Date.now() - new Date(f.createdAt).getTime();
    if (Number.isFinite(age) && age > STALE_DRAFT_MS) {
      await db.auth.mfa.unenroll({ factorId: f.id });
    }
  }

  // Checking the current names is necessary but NOT sufficient, because
  // this action reserves nothing — the draft factor is created later, in
  // the browser. Two prepares that land before either enrolls see the
  // same list and return the same name, and a duplicate name is
  // destructive here: auth-js's enroll-failure cleanup looks up the
  // VERIFIED webauthn factor holding that name and unenrolls it, so the
  // second tab deletes the key the first one just enrolled.
  //
  // A per-attempt discriminator is what makes two concurrent prepares
  // differ. Added only once a verified key exists — i.e. only when there
  // is something a collision could destroy. The first key, where the
  // worst case is a plain duplicate error, keeps the name as typed.
  const base = cleanFriendlyName(rawName, t("twoFactorUnnamedKey"));
  const hasVerifiedKey = factors.some(
    (f) => f.factorType === "webauthn" && f.status === "verified"
  );
  const friendlyName = uniqueFriendlyName(
    hasVerifiedKey ? `${base} ${randomBytes(2).toString("hex")}` : base,
    factors.map((f) => f.friendlyName)
  );

  return { ok: true, friendlyName };
}

export type MfaRecordWebauthnResult =
  | { ok: true; factorId: string }
  | { ok: false; message: string };

/** How recently a factor must have been created to count as "just enrolled". */
const ENROLLMENT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Record the security key the browser just enrolled.
 *
 * Resolved by the friendly name THIS SERVER generated in
 * mfaPrepareWebauthnEnrollment — not by anything the client discovered.
 * register() returns tokens rather than a factor id, and the `user` it
 * embeds is not something to hang a successful enrollment on: if GoTrue
 * ever omits `factors` there, the key is enrolled but the user is told it
 * failed, and their retry mints a duplicate.
 *
 * Two guards make the free-form argument safe. `listFactors()` is scoped
 * to the caller's own session, so a forged name can only ever match
 * something the caller already owns; and the factor must have been
 * created in the last few minutes, so this exported action cannot be used
 * to mint an `mfa_enrolled` row for a key enrolled weeks ago.
 * auth_events_audit is what the recovery runbook tells the owner to trust.
 */
export async function mfaRecordWebauthnEnrolled(
  friendlyName: string
): Promise<MfaRecordWebauthnResult> {
  const db = await createSupabaseServerClient();
  const t = await getTSafe();
  const userId = await currentUserId();
  if (!userId) return { ok: false, message: t("twoFactorNotSignedIn") };

  const { data } = await db.auth.mfa.listFactors();
  const factor = (data?.all ?? [])
    .map(toFactor)
    .filter((f) => f.factorType === "webauthn" && f.status === "verified")
    .find((f) => {
      if (f.friendlyName !== friendlyName) return false;
      const age = Date.now() - new Date(f.createdAt).getTime();
      return Number.isFinite(age) && age <= ENROLLMENT_WINDOW_MS;
    });

  if (!factor) {
    return { ok: false, message: t("twoFactorKeyEnrollFailed") };
  }

  // Throttled, but the limit never fails the action: the enrolment has
  // already happened at GoTrue by the time this runs, so reporting a
  // failure here would strand a user whose key exists. Over budget, the
  // audit row is dropped and the enrolment still succeeds. That bounds
  // what this exported action can write into auth_events_audit — the
  // trail the recovery runbook tells the owner to trust — without
  // inventing a way to lose a key. A real enrolment calls this once.
  const { success: withinAuditBudget } = await mfaEnrollRateLimit.limit(userId);
  if (withinAuditBudget) {
    await auditMfa(
      "mfa_enrolled",
      {
        factorId: factor.id,
        factorType: "webauthn",
        friendlyName: factor.friendlyName,
      },
      userId
    );
  }
  revalidatePath("/account");
  return { ok: true, factorId: factor.id };
}

// ─── Removing a factor ───────────────────────────────────────────────

export type MfaRemoveResult =
  | { ok: true }
  | {
      ok: false;
      error: "mfa_verify" | "last_factor" | "not_found" | "unknown";
      message: string;
      redirectTo?: string;
    };

/**
 * Stripping a second factor is exactly what an attacker with a stolen
 * session wants to do, so it demands a FRESH second-factor verification
 * — not a password.
 *
 * The old flow asked for the account password instead, which was worse
 * in three ways: it was an unthrottled password oracle, it re-issued the
 * session at AAL1 (signInWithPassword downgrades — so "confirming"
 * actually weakened the session), and it left OAuth accounts, which have
 * no password to type, unable to manage 2FA at all.
 */
export async function mfaRemoveFactor(
  factorId: string,
  opts: { confirmDisableAll?: boolean } = {}
): Promise<MfaRemoveResult> {
  const db = await createSupabaseServerClient();
  const t = await getTSafe();
  const userId = await currentUserId();
  if (!userId) {
    return { ok: false, error: "unknown", message: t("twoFactorNotSignedIn") };
  }

  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const mfa = await requireMfaStepUp(db as unknown as SupabaseClient, {
    fresh: true,
    next: "/account",
  });
  if (!mfa.ok) {
    return {
      ok: false,
      error: "mfa_verify",
      message: mfa.message,
      redirectTo: mfa.redirectTo,
    };
  }

  // After the gate, not before: a bounce to /login/mfa and back is one
  // user intention, and it must not cost two of the six hourly attempts.
  const { success } = await mfaUnenrollRateLimit.limit(userId);
  if (!success) {
    return { ok: false, error: "unknown", message: t("twoFactorTooManyAttempts") };
  }

  const { data } = await db.auth.mfa.listFactors();
  const factors = (data?.all ?? []).map(toFactor);
  const target = factors.find((f) => f.id === factorId);
  if (!target) {
    return { ok: false, error: "not_found", message: t("twoFactorMethodNotFound") };
  }

  if (
    target.status === "verified" &&
    isLastVerifiedFactor(factors, factorId) &&
    !opts.confirmDisableAll
  ) {
    return {
      ok: false,
      error: "last_factor",
      message: t("twoFactorRemoveLastWarning"),
    };
  }

  const { error } = await db.auth.mfa.unenroll({ factorId });
  if (error) {
    return { ok: false, error: "unknown", message: error.message };
  }
  await auditMfa(
    "mfa_unenrolled",
    { factorId, factorType: target.factorType, friendlyName: target.friendlyName },
    userId
  );
  revalidatePath("/account");
  return { ok: true };
}

// ─── Login-time challenge ────────────────────────────────────────────

/** Used by the login MFA challenge page (authenticator-app path). */
export async function mfaVerifyChallenge(
  factorId: string,
  code: string,
  next = "/trees"
): Promise<MfaVerifyResult & { redirectTo?: string }> {
  const t = await getTSafe();
  const cleaned = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(cleaned)) {
    return { ok: false, message: t("twoFactorBadCode") };
  }
  const db = await createSupabaseServerClient();

  // Throttled per account AND per IP (see mfaVerifyAllowed): per account
  // because the attacker who matters already holds the password and is
  // guessing six digits, per IP because per-account alone would let that
  // same attacker keep the real owner locked out of their own factor.
  const {
    data: { user },
  } = await db.auth.getUser();
  // Fail closed: without a user there is nothing to throttle against, and
  // running challenge+verify unthrottled is precisely the brute-force
  // this limiter exists to stop.
  if (!user) return { ok: false, message: t("mfaStepUpUnavailable") };
  if (!(await mfaVerifyAllowed(user.id))) {
    return { ok: false, message: t("twoFactorTooManyAttempts") };
  }

  // Was this a sign-in, or a step-up in the middle of one? Read it from
  // the session BEFORE the verify elevates it — a session already at
  // aal2 is re-verifying (force=1), not logging in. Derived rather than
  // passed in: a server action's arguments are client-controlled, and an
  // attacker must not be able to suppress the login row that these two
  // actions are the only source of for MFA accounts.
  const wasStepUp = await sessionIsAal2(db);

  const challenge = await db.auth.mfa.challenge({ factorId });
  if (challenge.error || !challenge.data) {
    return { ok: false, message: challenge.error?.message ?? "Could not start challenge." };
  }
  const verify = await db.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: cleaned,
  });
  if (verify.error) {
    await auditMfa("mfa_challenge_failed", { reason: verify.error.message }, user.id);
    return { ok: false, message: t("twoFactorBadCode") };
  }
  if (!wasStepUp) await auditSecondFactorLogin("mfa_totp", user);
  const { resolvePostAuthDestination } = await import(
    "@/lib/auth/post-auth-destination"
  );
  const redirectTo = await resolvePostAuthDestination(db, user.id, next);
  return { ok: true, redirectTo };
}

/**
 * Called after a successful client-side WebAuthn assertion. The
 * verification itself happened browser↔GoTrue — this only records the
 * event and works out where to send the user.
 *
 * Honest gap: a FAILED key assertion never reaches the server, so
 * mfa_challenge_failed can't be audited for webauthn the way it is for
 * TOTP. GoTrue's own logs are the record for those.
 */
export async function mfaCompleteWebauthnLogin(
  next = "/trees"
): Promise<{ ok: true; redirectTo: string } | { ok: false; message: string }> {
  const db = await createSupabaseServerClient();
  const t = await getTSafe();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { ok: false, message: t("mfaStepUpUnavailable") };

  // Only audit a login we can actually see. If the refreshed cookie
  // hasn't reached this request yet we still hand back the destination —
  // the page there enforces its own gate, so navigating is safe — but we
  // don't claim a second factor we can't observe.
  // Unlike the TOTP path, the ceremony has already elevated the session
  // by the time this runs, so "was this a sign-in or a step-up" can no
  // longer be derived — and it is NOT taken from the client, because a
  // client-supplied label steers the trail in both directions, including
  // recording a step-up as a fresh sign-in. Every verified assertion is
  // recorded; the rate limit below bounds how many rows one session can
  // write, which an unthrottled exported action could otherwise do in a
  // loop.
  if (await sessionIsAal2(db)) {
    if (await mfaVerifyAllowed(user.id)) {
      await auditSecondFactorLogin("mfa_webauthn", user);
    }
  }

  const { resolvePostAuthDestination } = await import(
    "@/lib/auth/post-auth-destination"
  );
  const redirectTo = await resolvePostAuthDestination(db, user.id, next);
  return { ok: true, redirectTo };
}
