"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTSafe } from "@/lib/i18n/server";
import { sessionIdFromToken } from "@/lib/auth/mfa-stepup";
import {
  auditMfa,
  auditSecondFactorLogin,
  loadAllFactors,
  mfaVerifyAllowed,
  sessionIsAal2,
} from "@/lib/auth/mfa-shared";
import {
  MAX_VERIFIED_FACTORS,
  canEnrollAnotherFactor,
  cleanFriendlyName,
  uniqueFriendlyName,
} from "@/lib/auth/mfa-policy";
import { mfaEnrollRateLimit } from "@/lib/ratelimit";
import * as webauthn from "@/lib/webauthn/server";

// ─── Security keys (self-hosted WebAuthn) ────────────────────────────
//
// Hosted Supabase will not enable WebAuthn as an MFA factor — GoTrue
// answers 422 and the Management API refuses to turn it on — so the
// ceremony runs here instead, against our own credential table, and the
// result is bound to the session id that every access token carries.
// Migration 0056 has the full reasoning and the database side.
//
// Each ceremony is two actions, because the middle of it happens in the
// browser (navigator.credentials, which no server can call):
//
//   start*  — decide whether this is allowed, mint a challenge, store it.
//   finish* — redeem that challenge exactly once, verify the signature,
//             write what it proved.
//
// Every identity fact used below comes from `identify()`, i.e. from a
// token GoTrue has just validated. No action here takes a user id or a
// session id as an argument, and none should: those two values are the
// entire basis of the gate.

type Identity = {
  db: SupabaseClient;
  userId: string;
  email: string | null;
  sessionId: string;
};

/**
 * The caller, as the server understands them.
 *
 * getUser() validates the token against GoTrue; the session id is then
 * read from that same validated token. Returns null rather than throwing
 * so every caller has to deal with "not signed in" explicitly.
 *
 * A token with no usable `session_id` claim yields null too. There is no
 * safe way to run a session-bound ceremony without one, and inventing a
 * fallback (per-account instead of per-session) would quietly discard the
 * property that makes a stolen session useless.
 */
async function identify(): Promise<Identity | null> {
  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const token = session?.access_token;
  if (!token) return null;

  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;

  const sessionId = sessionIdFromToken(token);
  if (!sessionId) return null;

  return {
    db: db as unknown as SupabaseClient,
    userId: data.user.id,
    email: data.user.email ?? null,
    sessionId,
  };
}

// ─── Enrolment ───────────────────────────────────────────────────────

export type WebauthnStartRegistrationResult =
  | {
      ok: true;
      optionsJSON: PublicKeyCredentialCreationOptionsJSON;
      challengeId: string;
      friendlyName: string;
    }
  | { ok: false; message: string; redirectTo?: string };

/**
 * FRESH step-up, matching TOTP enrolment (see requireEnrollmentStepUp in
 * ./mfa-actions.ts for the full reasoning).
 *
 * The short version: enrolment mints a second factor, so allowing it from
 * a stale session is a two-step laundering route — add a key you control,
 * authenticate with it, and every `fresh: true` gate reopens. Writing the
 * enrolment as a 'register' verification (below) stops the ONE-step
 * version, where enrolling alone would count as a challenge; it does not
 * stop the two-step version. This does.
 *
 * An account with no verified factor is unaffected: requireMfaStepUp's
 * pass-through returns before the freshness check, so a first key still
 * enrols from an ordinary session.
 */
export async function webauthnStartRegistration(
  rawName: string
): Promise<WebauthnStartRegistrationResult> {
  const t = await getTSafe();
  const me = await identify();
  if (!me) return { ok: false, message: t("twoFactorNotSignedIn") };

  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const stepUp = await requireMfaStepUp(me.db, { fresh: true, next: "/account" });
  if (!stepUp.ok) {
    return { ok: false, message: stepUp.message, redirectTo: stepUp.redirectTo };
  }

  const { success } = await mfaEnrollRateLimit.limit(me.userId);
  if (!success) return { ok: false, message: t("twoFactorTooManyAttempts") };

  const { factors, credentials } = await loadAllFactors(me.db, me.userId);
  if (!canEnrollAnotherFactor(factors)) {
    return {
      ok: false,
      message: t("twoFactorMaxReached", { max: MAX_VERIFIED_FACTORS }),
    };
  }

  // A security key may only be added to an account that already has a
  // native factor, and this is a security rule rather than a preference.
  //
  // GoTrue refuses to enrol a factor from an aal1 session — but only when
  // it can SEE a verified factor, and it cannot see ours. So an account
  // whose only protection is a key looks factor-less to GoTrue, and
  // anyone holding a stolen session can enrol a TOTP factor of their own
  // straight against /auth/v1/factors (the anon key and project URL ship
  // in the client bundle), verify it, and be handed a genuine aal2 token
  // — which satisfies every gate in this app and the database policies
  // too, without ever touching the victim's key.
  //
  // Keeping at least one native factor on the account means GoTrue's own
  // guard always fires, which closes that door at the only place it can
  // be closed. It also happens to guarantee the backup factor the account
  // page has always nudged toward. mfaRemoveFactor enforces the other
  // half: the last native factor cannot be removed while a key remains.
  const hasNativeFactor = factors.some(
    (f) => f.source === "supabase" && f.status === "verified"
  );
  if (!hasNativeFactor) {
    return { ok: false, message: t("twoFactorKeyNeedsApp") };
  }

  const friendlyName = uniqueFriendlyName(
    cleanFriendlyName(rawName, t("twoFactorUnnamedKey")),
    factors.map((f) => f.friendlyName)
  );

  const { options } = await webauthn.buildRegistrationOptions({
    userId: me.userId,
    // Shown by the browser/OS alongside the key. The account's own email,
    // never anything the client supplied.
    userName: me.email ?? me.userId,
    existing: credentials,
  });

  const challengeId = await webauthn.storeChallenge({
    userId: me.userId,
    sessionId: me.sessionId,
    kind: "register",
    challenge: options.challenge,
  });
  if (!challengeId) return { ok: false, message: t("twoFactorKeyEnrollFailed") };

  return { ok: true, optionsJSON: options, challengeId, friendlyName };
}

export type WebauthnFinishRegistrationResult =
  | { ok: true }
  | { ok: false; message: string };

/**
 * `friendlyName` comes back through the browser and is therefore not
 * trusted: it is re-cleaned and re-uniqued here rather than stored as
 * received. It is only ever a label on the caller's own credential, so
 * the worst a tampered value can do is mislabel their own key — but
 * "bounded and printable" is still enforced server-side.
 *
 * The five-factor cap is checked in start* and not re-checked here. Two
 * ceremonies racing can leave six, which is a cosmetic overshoot of a
 * limit that exists to keep the account page readable — whereas refusing
 * a key the user has already touched, after the ceremony succeeded, would
 * lose them a real enrolment.
 */
export async function webauthnFinishRegistration(
  challengeId: string,
  response: RegistrationResponseJSON,
  friendlyName: string
): Promise<WebauthnFinishRegistrationResult> {
  const t = await getTSafe();
  const me = await identify();
  if (!me) return { ok: false, message: t("twoFactorNotSignedIn") };

  const expectedChallenge = await webauthn.consumeChallenge({
    id: challengeId,
    userId: me.userId,
    sessionId: me.sessionId,
    kind: "register",
  });
  if (!expectedChallenge) {
    return { ok: false, message: t("twoFactorKeyEnrollFailed") };
  }

  const rp = await webauthn.relyingParty();
  const outcome = await webauthn.verifyRegistration({
    response,
    expectedChallenge,
    rp,
  });
  if (!outcome.ok) {
    await auditMfa(
      "mfa_challenge_failed",
      { phase: "register", factorType: "webauthn", reason: outcome.reason },
      me.userId
    );
    return { ok: false, message: t("twoFactorKeyEnrollFailed") };
  }

  const { factors } = await loadAllFactors(me.db, me.userId);

  // Re-checked here, not only in start*. The two calls bracket a browser
  // ceremony, and GoTrue's unenroll endpoint is reachable directly, so
  // the account's last native factor can in principle disappear in
  // between — which would land us in exactly the state this rule exists
  // to prevent: a key with nothing behind it, and an account that looks
  // factor-less to GoTrue. Cheap to check twice; the user simply retries.
  if (!factors.some((f) => f.source === "supabase" && f.status === "verified")) {
    return { ok: false, message: t("twoFactorKeyNeedsApp") };
  }

  const name = uniqueFriendlyName(
    cleanFriendlyName(friendlyName, t("twoFactorUnnamedKey")),
    factors.map((f) => f.friendlyName)
  );

  const inserted = await webauthn.insertCredential({
    userId: me.userId,
    credentialId: outcome.credentialId,
    publicKey: outcome.publicKey,
    signCount: outcome.signCount,
    transports: outcome.transports,
    friendlyName: name,
    aaguid: outcome.aaguid,
    deviceType: outcome.deviceType,
    backedUp: outcome.backedUp,
  });
  if (!inserted.ok) {
    return {
      ok: false,
      message:
        inserted.reason === "duplicate"
          ? t("twoFactorKeyDuplicate")
          : t("twoFactorKeyEnrollFailed"),
    };
  }

  // Enrolling is not a challenge, but it does prove the key is present —
  // and without this row the gate would bounce the user to a challenge
  // screen seconds after they added their first key, because the account
  // is now protected while the session has proven nothing. Recorded as
  // 'register' so it can never satisfy the freshness window.
  await webauthn.recordSessionVerification({
    sessionId: me.sessionId,
    userId: me.userId,
    method: "register",
  });

  await auditMfa(
    "mfa_enrolled",
    {
      credentialId: inserted.id,
      factorType: "webauthn",
      source: "local",
      friendlyName: name,
    },
    me.userId
  );
  revalidatePath("/account");
  return { ok: true };
}

// ─── Challenge ───────────────────────────────────────────────────────

export type WebauthnStartAuthenticationResult =
  | {
      ok: true;
      optionsJSON: PublicKeyCredentialRequestOptionsJSON;
      challengeId: string;
    }
  | { ok: false; message: string };

/**
 * Rate-limited on the way in, not only on the way out. Minting challenges
 * is a write, and an aal1 session that knows the password could otherwise
 * sit in a loop issuing them.
 */
export async function webauthnStartAuthentication(): Promise<WebauthnStartAuthenticationResult> {
  const t = await getTSafe();
  const me = await identify();
  if (!me) return { ok: false, message: t("mfaStepUpUnavailable") };

  if (!(await mfaVerifyAllowed(me.userId))) {
    return { ok: false, message: t("twoFactorTooManyAttempts") };
  }

  const credentials = await webauthn.listCredentials(me.userId);
  if (credentials.length === 0) {
    return { ok: false, message: t("twoFactorMethodNotFound") };
  }

  const { options } = await webauthn.buildAuthenticationOptions(credentials);
  const challengeId = await webauthn.storeChallenge({
    userId: me.userId,
    sessionId: me.sessionId,
    kind: "authenticate",
    challenge: options.challenge,
  });
  if (!challengeId) return { ok: false, message: t("twoFactorKeyFailed") };

  return { ok: true, optionsJSON: options, challengeId };
}

export type WebauthnFinishAuthenticationResult =
  | { ok: true; redirectTo: string }
  | { ok: false; message: string };

/**
 * The ceremony that actually elevates a session.
 *
 * Unlike the native WebAuthn path this replaces, a FAILED assertion
 * reaches the server here, so `mfa_challenge_failed` can finally be
 * recorded for security keys the way it always was for TOTP — the gap the
 * old implementation had to document and live with.
 */
export async function webauthnFinishAuthentication(
  challengeId: string,
  response: AuthenticationResponseJSON,
  next = "/trees"
): Promise<WebauthnFinishAuthenticationResult> {
  const t = await getTSafe();
  const me = await identify();
  if (!me) return { ok: false, message: t("mfaStepUpUnavailable") };

  if (!(await mfaVerifyAllowed(me.userId))) {
    return { ok: false, message: t("twoFactorTooManyAttempts") };
  }

  // Read BEFORE anything is written: a session that is already satisfied
  // is re-verifying (force=1), not signing in, and recording that as a
  // fresh login would put sign-ins in the audit trail that never
  // happened. Derived here rather than passed in — a client-supplied
  // flag would steer the trail in both directions.
  const wasSatisfied =
    (await sessionIsAal2(me.db)) ||
    (await webauthn.hasSessionVerification(me.sessionId, me.userId));

  const expectedChallenge = await webauthn.consumeChallenge({
    id: challengeId,
    userId: me.userId,
    sessionId: me.sessionId,
    kind: "authenticate",
  });
  if (!expectedChallenge) {
    await auditMfa(
      "mfa_challenge_failed",
      { factorType: "webauthn", reason: "no_challenge" },
      me.userId
    );
    return { ok: false, message: t("twoFactorKeyFailed") };
  }

  // Scoped to this user's own credentials, so an assertion signed by a
  // key registered on another account finds nothing to verify against.
  const credentials = await webauthn.listCredentials(me.userId);
  const credential = credentials.find((c) => c.credentialId === response.id);
  if (!credential) {
    await auditMfa(
      "mfa_challenge_failed",
      { factorType: "webauthn", reason: "unknown_credential" },
      me.userId
    );
    return { ok: false, message: t("twoFactorKeyFailed") };
  }

  const rp = await webauthn.relyingParty();
  const outcome = await webauthn.verifyAuthentication({
    response,
    expectedChallenge,
    credential,
    rp,
  });
  if (!outcome.ok) {
    await auditMfa(
      "mfa_challenge_failed",
      { factorType: "webauthn", reason: outcome.reason },
      me.userId
    );
    return { ok: false, message: t("twoFactorKeyFailed") };
  }

  await webauthn.touchCredential(credential.id, outcome.newCounter);

  // If this write fails the ceremony has to fail with it. Reporting
  // success without it would send the user back to a page that asks them
  // to verify again, forever, with no way to tell why.
  const recorded = await webauthn.recordSessionVerification({
    sessionId: me.sessionId,
    userId: me.userId,
    method: "webauthn",
  });
  if (!recorded) return { ok: false, message: t("twoFactorKeyFailed") };

  if (!wasSatisfied) {
    await auditSecondFactorLogin("mfa_webauthn", {
      id: me.userId,
      email: me.email,
    });
  }

  const { resolvePostAuthDestination } = await import(
    "@/lib/auth/post-auth-destination"
  );
  const redirectTo = await resolvePostAuthDestination(me.db, me.userId, next);
  return { ok: true, redirectTo };
}
