import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { appOrigin } from "@/lib/app-origin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceSupabase } from "@/lib/supabase/service";

// The WebAuthn half of the second factor: relying-party identity, the
// challenge store, and the credential rows.
//
// Hosted Supabase refuses to enable WebAuthn as a native MFA factor, so
// the ceremony runs here instead (0056 explains the whole shape). The
// cryptography is entirely @simplewebauthn's — attestation parsing,
// signature verification, COSE key decoding, the counter rule. What this
// file owns is the state around it: issuing a challenge exactly once,
// binding it to one session, and storing what the ceremony produced.
//
// Every write goes through the service role. There is no RLS policy that
// would let a client insert a credential row, and that is the point: a
// client that could write one would have enrolled a factor without ever
// touching an authenticator.

/** Shown in the browser/OS prompt ("Use your security key with …"). */
const RP_NAME = "Family Tree";

/** Single-use, and short — five minutes is a generous ceremony. */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * The service client, or null if it cannot be built.
 *
 * serviceSupabase() throws when SUPABASE_SERVICE_ROLE_KEY is absent, and
 * listCredentials() now runs on every /account load — so an unset key
 * would turn a page everyone opens into a 500. Each caller below handles
 * null in its own safe direction: reads report "no keys", writes report
 * failure. Nothing here can grant access by degrading, because the gate
 * itself never comes through this file: requireMfaStepUp and the RLS
 * policies ask Postgres directly, under the caller's own JWT.
 */
function svc(): SupabaseClient | null {
  try {
    return serviceSupabase();
  } catch (err) {
    console.warn("[webauthn] service client unavailable", err);
    return null;
  }
}

export type RelyingParty = { rpID: string; expectedOrigin: string };

/**
 * Derived per request rather than configured.
 *
 * WebAuthn binds a credential to the exact hostname it was created on, so
 * the RP ID has to BE the host the user is looking at — otherwise the
 * browser refuses the ceremony before the server sees anything. Taking it
 * from the request means localhost, previews and production each work
 * against their own credentials with no configuration, which is also what
 * finally makes this feature testable outside production.
 *
 * A forged Host header cannot turn this into an attack: it only changes
 * what we tell @simplewebauthn to EXPECT, and the origin the browser
 * signed into clientDataJSON still has to match. Lying about the host
 * makes verification fail, never pass.
 */
export async function relyingParty(): Promise<RelyingParty> {
  const origin = await appOrigin();
  return { rpID: new URL(origin).hostname, expectedOrigin: origin };
}

// ─── Stored credentials ──────────────────────────────────────────────

export type StoredCredential = {
  /** Our row id — what the account page removes by. */
  id: string;
  /** The authenticator's own id, base64url. */
  credentialId: string;
  publicKey: string;
  signCount: number;
  transports: AuthenticatorTransportFuture[] | null;
  friendlyName: string | null;
  createdAt: string;
};

type CredentialRow = {
  id: string;
  credential_id: string;
  public_key: string;
  sign_count: number | string;
  transports: string[] | null;
  friendly_name: string | null;
  created_at: string;
};

function toCredential(row: CredentialRow): StoredCredential {
  return {
    id: row.id,
    credentialId: row.credential_id,
    publicKey: row.public_key,
    // bigint arrives from PostgREST as a string.
    signCount: Number(row.sign_count) || 0,
    transports: (row.transports as AuthenticatorTransportFuture[] | null) ?? null,
    friendlyName: row.friendly_name,
    createdAt: row.created_at,
  };
}

/**
 * True when the credential tables aren't there yet.
 *
 * Only reachable in the window between deploying this code and applying
 * 0056. Callers treat it as "this account has no keys", which is exactly
 * the behaviour that existed before the feature — never as a lookup
 * failure, because failing a login page open on a missing table would be
 * a worse outcome than the feature simply being absent.
 */
export function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function listCredentials(userId: string): Promise<StoredCredential[]> {
  const db = svc();
  if (!db) return [];
  const { data, error } = await db
    .from("webauthn_credentials")
    .select("id, credential_id, public_key, sign_count, transports, friendly_name, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as CredentialRow[]).map(toCredential);
}

export type InsertCredentialResult =
  | { ok: true; id: string }
  | { ok: false; reason: "duplicate" | "failed" };

export async function insertCredential(input: {
  userId: string;
  credentialId: string;
  publicKey: string;
  signCount: number;
  transports: AuthenticatorTransportFuture[] | null;
  friendlyName: string;
  aaguid: string | null;
  deviceType: string | null;
  backedUp: boolean | null;
}): Promise<InsertCredentialResult> {
  const db = svc();
  if (!db) return { ok: false, reason: "failed" };
  const { data, error } = await db
    .from("webauthn_credentials")
    .insert({
      user_id: input.userId,
      credential_id: input.credentialId,
      public_key: input.publicKey,
      sign_count: input.signCount,
      transports: input.transports,
      friendly_name: input.friendlyName,
      aaguid: input.aaguid,
      device_type: input.deviceType,
      backed_up: input.backedUp,
    })
    .select("id")
    .single();
  if (error) {
    // 23505 — this authenticator is already registered, here or on
    // another account. Worth telling the user apart from a real failure:
    // "you already added this key" is actionable, "something went wrong"
    // is not.
    return { ok: false, reason: error.code === "23505" ? "duplicate" : "failed" };
  }
  return { ok: true, id: (data as { id: string }).id };
}

/** Persist the counter the authenticator just reported, and stamp usage. */
export async function touchCredential(rowId: string, newCounter: number): Promise<void> {
  await svc()
    ?.from("webauthn_credentials")
    .update({ sign_count: newCounter, last_used_at: new Date().toISOString() })
    .eq("id", rowId);
}

/** Scoped to the owner so a forged row id can only ever delete your own. */
export async function deleteCredential(userId: string, rowId: string): Promise<boolean> {
  const db = svc();
  if (!db) return false;
  const { data, error } = await db
    .from("webauthn_credentials")
    .delete()
    .eq("id", rowId)
    .eq("user_id", userId)
    .select("id");
  return !error && (data?.length ?? 0) > 0;
}

// ─── Challenges ──────────────────────────────────────────────────────

export type ChallengeKind = "register" | "authenticate";

/**
 * Issue a challenge, replacing any outstanding one of the same kind for
 * this session.
 *
 * The replace matters twice over: it bounds the table (a signed-in
 * password holder could otherwise sit in a loop creating rows until the
 * daily purge), and it means a user who abandons a ceremony and starts
 * again isn't racing their own previous attempt.
 */
export async function storeChallenge(input: {
  userId: string;
  sessionId: string;
  kind: ChallengeKind;
  challenge: string;
}): Promise<string | null> {
  const db = svc();
  if (!db) return null;
  await db
    .from("webauthn_challenges")
    .delete()
    .eq("user_id", input.userId)
    .eq("session_id", input.sessionId)
    .eq("kind", input.kind);

  const { data, error } = await db
    .from("webauthn_challenges")
    .insert({
      user_id: input.userId,
      session_id: input.sessionId,
      kind: input.kind,
      challenge: input.challenge,
      expires_at: new Date(Date.now() + CHALLENGE_TTL_MS).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) return null;
  return (data as { id: string }).id;
}

/**
 * Redeem a challenge. Returns the value the authenticator was supposed to
 * sign, or null if there is nothing valid to redeem.
 *
 * A single DELETE ... RETURNING, deliberately: it is the atomicity that
 * makes a challenge single-use, so two concurrent attempts cannot both
 * come away with the same nonce.
 *
 * All four predicates carry weight, and they live here — in one helper
 * used by both ceremonies — so they cannot drift apart:
 *
 *   id + user_id  — you can only redeem your own.
 *   session_id    — a challenge issued to one sign-in cannot be completed
 *                   by another.
 *   kind          — a REGISTRATION challenge must never be replayable
 *                   into an authentication. Nothing else would catch it:
 *                   both verifiers only compare the challenge string, so
 *                   without this predicate the swap is invisible.
 *   expires_at    — stale nonces are not nonces.
 */
export async function consumeChallenge(input: {
  id: string;
  userId: string;
  sessionId: string;
  kind: ChallengeKind;
}): Promise<string | null> {
  const db = svc();
  if (!db) return null;
  const { data, error } = await db
    .from("webauthn_challenges")
    .delete()
    .eq("id", input.id)
    .eq("user_id", input.userId)
    .eq("session_id", input.sessionId)
    .eq("kind", input.kind)
    .gt("expires_at", new Date().toISOString())
    .select("challenge");
  if (error || !data || data.length !== 1) return null;
  return (data[0] as { challenge: string }).challenge;
}

// ─── Session verifications ───────────────────────────────────────────

/**
 * Record that this session has proven a key.
 *
 * `method` is the difference between "verified" and "recently verified" —
 * see 0056. A 'register' row lets a first-time enroller keep browsing
 * without an immediate second ceremony; only a 'webauthn' row satisfies
 * the freshness window that guards destructive actions.
 */
export async function recordSessionVerification(input: {
  sessionId: string;
  userId: string;
  method: "webauthn" | "register";
}): Promise<boolean> {
  const db = svc();
  if (!db) return false;
  const { error } = await db.from("mfa_session_verifications").upsert(
    {
      session_id: input.sessionId,
      user_id: input.userId,
      method: input.method,
      verified_at: new Date().toISOString(),
    },
    {
      onConflict: "session_id",
      // An enrolment must never overwrite a real challenge. The row holds
      // one method, so upserting 'register' over a 'webauthn' row would
      // take the freshness a user earned by touching their key and throw
      // it away — leaving them re-challenged minutes later for having
      // added a BACKUP key. 'webauthn' always wins and always refreshes;
      // 'register' only fills an empty slot.
      ignoreDuplicates: input.method === "register",
    }
  );
  return !error;
}

/**
 * Used on sign-out so the row dies with the session it describes.
 *
 * Scoped to the owner as well as the session. The session id reaching
 * here comes from the cookie-local getSession(), which is deliberately
 * not signature-checked, so without the user_id predicate a hand-written
 * cookie naming somebody else's session would delete their verification
 * and bounce them back through the challenge. Every other service-role
 * write in this file is user-scoped; this one was the outlier.
 */
export async function deleteSessionVerification(
  sessionId: string,
  userId: string
): Promise<void> {
  await svc()
    ?.from("mfa_session_verifications")
    .delete()
    .eq("session_id", sessionId)
    .eq("user_id", userId);
}

export async function hasSessionVerification(
  sessionId: string,
  userId: string
): Promise<boolean> {
  const db = svc();
  if (!db) return false;
  const { data, error } = await db
    .from("mfa_session_verifications")
    .select("session_id")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  return !error && !!data;
}

// ─── Ceremonies ──────────────────────────────────────────────────────

/**
 * `excludeCredentials` is what makes the authenticator say "you already
 * registered this one" instead of silently creating a second credential
 * for the same key — a much better error than the unique-violation we'd
 * otherwise hand back after the fact.
 *
 * residentKey 'discouraged': this is a SECOND factor, so it should not
 * consume a discoverable-credential slot on the authenticator (they are
 * scarce on hardware keys) and should not present itself as a way to sign
 * in on its own. userVerification 'preferred' takes the PIN or the
 * fingerprint when the device offers one and still accepts a plain
 * touch-only key.
 */
export async function buildRegistrationOptions(input: {
  userId: string;
  userName: string;
  existing: readonly StoredCredential[];
}): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; rp: RelyingParty }> {
  const rp = await relyingParty();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.rpID,
    userID: new TextEncoder().encode(input.userId),
    userName: input.userName,
    attestationType: "none",
    excludeCredentials: input.existing.map((c) => ({
      id: c.credentialId,
      transports: c.transports ?? undefined,
    })),
    authenticatorSelection: {
      residentKey: "discouraged",
      userVerification: "preferred",
    },
  });
  return { options, rp };
}

export async function buildAuthenticationOptions(
  credentials: readonly StoredCredential[]
): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; rp: RelyingParty }> {
  const rp = await relyingParty();
  const options = await generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: credentials.map((c) => ({
      id: c.credentialId,
      transports: c.transports ?? undefined,
    })),
    userVerification: "preferred",
  });
  return { options, rp };
}

export type RegistrationOutcome =
  | {
      ok: true;
      credentialId: string;
      publicKey: string;
      signCount: number;
      transports: AuthenticatorTransportFuture[] | null;
      aaguid: string | null;
      deviceType: string | null;
      backedUp: boolean | null;
    }
  | { ok: false; reason: string };

/**
 * `requireUserVerification: false` is deliberate and must stay.
 *
 * The library defaults it to TRUE. Our options ask for 'preferred', so a
 * touch-only security key (no PIN, no biometric) legitimately returns
 * UV=0 — and with the default we would reject exactly the hardware this
 * feature was asked for. Possession of the key is the factor; UV is a
 * bonus we take when the device offers it.
 */
export async function verifyRegistration(input: {
  response: RegistrationResponseJSON;
  expectedChallenge: string;
  rp: RelyingParty;
}): Promise<RegistrationOutcome> {
  try {
    const verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.expectedOrigin,
      expectedRPID: input.rp.rpID,
      requireUserVerification: false,
    });
    if (!verification.verified || !verification.registrationInfo) {
      return { ok: false, reason: "not_verified" };
    }
    const info = verification.registrationInfo;
    return {
      ok: true,
      credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString("base64url"),
      signCount: info.credential.counter,
      transports: info.credential.transports ?? null,
      aaguid: info.aaguid || null,
      deviceType: info.credentialDeviceType ?? null,
      backedUp: info.credentialBackedUp ?? null,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "verify_failed" };
  }
}

export type AuthenticationOutcome =
  | { ok: true; newCounter: number }
  | { ok: false; reason: string };

/**
 * The stored counter is passed in so the library can enforce the replay
 * rule: an authenticator that reports a counter no higher than the one we
 * last saw is either cloned or replayed. Authenticators that always
 * report 0 (most platform ones) are exempt by the spec and by the
 * library, so this only fires on a genuine regression — which is why the
 * caller audits it under its own reason rather than as a bad signature.
 */
export async function verifyAuthentication(input: {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  credential: StoredCredential;
  rp: RelyingParty;
}): Promise<AuthenticationOutcome> {
  try {
    const verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.expectedOrigin,
      expectedRPID: input.rp.rpID,
      requireUserVerification: false,
      credential: {
        id: input.credential.credentialId,
        publicKey: new Uint8Array(Buffer.from(input.credential.publicKey, "base64url")),
        counter: input.credential.signCount,
        transports: input.credential.transports ?? undefined,
      },
    });
    if (!verification.verified) return { ok: false, reason: "not_verified" };
    return { ok: true, newCounter: verification.authenticationInfo.newCounter };
  } catch (err) {
    const message = err instanceof Error ? err.message : "verify_failed";
    return {
      ok: false,
      reason: /counter/i.test(message) ? "counter_regression" : message,
    };
  }
}
