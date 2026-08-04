"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTSafe } from "@/lib/i18n/server";
import {
  MAX_VERIFIED_FACTORS,
  canEnrollAnotherFactor,
  isLastVerifiedFactor,
  uniqueFriendlyName,
} from "@/lib/auth/mfa-policy";
import {
  auditMfa,
  auditSecondFactorLogin,
  loadAllFactors,
  mfaVerifyAllowed,
  sessionIsAal2,
  toFactor,
} from "@/lib/auth/mfa-shared";
import type { MfaFactor } from "@/lib/auth/mfa-types";
import { mfaEnrollRateLimit, mfaUnenrollRateLimit } from "@/lib/ratelimit";

export type { MfaFactor, MfaFactorType } from "@/lib/auth/mfa-types";

// ─── 2FA / MFA ───────────────────────────────────────────────────────
//
// Two kinds of second factor, stored in two different places:
//
//   totp     — a native Supabase factor. Enrolled server-side
//              (enroll → challenge → verify) and elevates the session to
//              AAL2, which is what the `aal` claim reports.
//   webauthn — a security key, Touch ID, Windows Hello. NOT a native
//              factor: hosted Supabase refuses to enable WebAuthn MFA, so
//              these live in our own table and prove themselves by
//              writing a session verification instead. The ceremony and
//              its actions are in ./webauthn-actions.ts; migration 0056
//              explains the whole design.
//
// Everything in this file that asks "what factors does this account have"
// must therefore use loadAllFactors(), not listFactors() alone — the
// cap and the last-factor warning are wrong and dangerous otherwise.
//
// Unverified TOTP drafts linger if the user navigates away mid-flow, so
// we sweep them; the sweep is type-scoped so it can never touch a key.

async function currentUserId(): Promise<string | null> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  return user?.id ?? null;
}

export async function listMfaFactors(): Promise<MfaFactor[]> {
  const db = await createSupabaseServerClient();
  const userId = await currentUserId();
  if (!userId) return [];
  // Every factor type from both stores, verified and draft alike — the
  // account page shows one row per method and the policy helpers need
  // the full picture to decide "is this the last one".
  const { factors } = await loadAllFactors(db as unknown as SupabaseClient, userId);
  return factors;
}

/**
 * Adding a factor to an account that already has one is itself a
 * privileged act, and GoTrue refuses it from an AAL1 session anyway — but
 * it refuses with a raw API string and no way forward. Asking first turns
 * that into the same "Verify 2FA →" link every other gate offers, on the
 * flow this whole feature is built around.
 *
 * FRESH, and this is load-bearing rather than belt-and-braces.
 *
 * Enrolment is a way to MINT a second factor, so an enrolment that only
 * needs a stale verification is a way to launder a stale session into a
 * fresh one: add an authenticator you control, verify with it, and every
 * `fresh: true` gate in the project reopens — including removing the
 * factor that was protecting the account, and (for security keys) the
 * service-role delete that GoTrue is not there to refuse. Marking the
 * enrolment itself as non-fresh, which is what this used to rely on,
 * only blocks doing it in one step.
 *
 * This costs a first-time enroller nothing: an account with no verified
 * factor is let through by the pass-through inside requireMfaStepUp,
 * which returns before the freshness check is ever reached. The only
 * people who see a re-verify prompt are those who already have 2FA and
 * last proved it more than fifteen minutes ago.
 */
async function requireEnrollmentStepUp(
  db: SupabaseClient
): Promise<{ ok: true } | { ok: false; message: string; redirectTo?: string }> {
  const { requireMfaStepUp } = await import("@/lib/auth/mfa-stepup");
  const mfa = await requireMfaStepUp(db, { fresh: true, next: "/account" });
  return mfa.ok
    ? { ok: true }
    : { ok: false, message: mfa.message, redirectTo: mfa.redirectTo };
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
  // doesn't accumulate orphan factors. Scoped to TOTP — and the cap is
  // counted across BOTH stores, so five security keys plus an
  // authenticator app is refused rather than silently allowed.
  const { factors } = await loadAllFactors(db as unknown as SupabaseClient, userId);
  if (!canEnrollAnotherFactor(factors)) {
    return {
      ok: false,
      message: t("twoFactorMaxReached", { max: MAX_VERIFIED_FACTORS }),
    };
  }
  const swept = new Set<string>();
  for (const f of factors) {
    if (f.source === "supabase" && f.factorType === "totp" && f.status === "unverified") {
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
    // GoTrue's text here is English and internal ("AAL2 required to
    // enroll a new factor"); a relative reading Dutch should not meet it.
    console.warn("[mfa] totp enroll failed", error?.message);
    return { ok: false, message: t("twoFactorSomethingWentWrong") };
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
    console.warn("[mfa] challenge failed", challenge.error?.message);
    return { ok: false, message: t("twoFactorSomethingWentWrong") };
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

// ─── Removing a factor ───────────────────────────────────────────────

export type MfaRemoveResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "mfa_verify"
        | "last_factor"
        /** Removing this would leave keys with no native factor behind them. */
        | "needs_native_factor"
        | "not_found"
        | "unknown";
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
 *
 * Handles both stores. Which one a factor lives in is looked up here
 * rather than accepted as an argument: the caller is a browser, and
 * deriving it removes the question of what a lie would do.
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

  const { factors } = await loadAllFactors(db as unknown as SupabaseClient, userId);
  const target = factors.find((f) => f.id === factorId);
  if (!target) {
    return { ok: false, error: "not_found", message: t("twoFactorMethodNotFound") };
  }

  // Counted across both stores: removing the last TOTP factor while a
  // security key remains is a swap, not a downgrade, and must not warn
  // as though 2FA were about to be switched off — while removing the
  // last key when nothing else exists must.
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

  // The other half of the rule enforced in webauthnStartRegistration: a
  // key holder must keep at least one NATIVE factor. Without one, GoTrue
  // sees a factor-less account and will let anyone holding a stolen
  // session enrol a factor of their own and reach aal2 — bypassing the
  // key entirely. Removing the last authenticator app while keys remain
  // would quietly re-open exactly that door, so it is refused rather
  // than warned about; there is a way forward either way (remove the
  // keys first, or add a second app).
  if (
    target.source === "supabase" &&
    target.status === "verified" &&
    factors.some((f) => f.source === "local") &&
    !factors.some(
      (f) => f.source === "supabase" && f.status === "verified" && f.id !== factorId
    )
  ) {
    return {
      ok: false,
      error: "needs_native_factor",
      message: t("twoFactorRemoveNeedsKeysFirst"),
    };
  }

  if (target.source === "local") {
    const { deleteCredential } = await import("@/lib/webauthn/server");
    const removed = await deleteCredential(userId, factorId);
    if (!removed) {
      return { ok: false, error: "not_found", message: t("twoFactorMethodNotFound") };
    }
  } else {
    const { error } = await db.auth.mfa.unenroll({ factorId });
    if (error) {
      console.warn("[mfa] unenroll failed", error.message);
      return { ok: false, error: "unknown", message: t("twoFactorSomethingWentWrong") };
    }
  }

  await auditMfa(
    "mfa_unenrolled",
    {
      factorId,
      factorType: target.factorType,
      friendlyName: target.friendlyName,
      source: target.source,
    },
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
  // the session BEFORE the verify elevates it — a session already
  // satisfied is re-verifying (force=1), not logging in. Derived rather
  // than passed in: a server action's arguments are client-controlled,
  // and an attacker must not be able to suppress the login row that
  // these two actions are the only source of for MFA accounts.
  //
  // "Satisfied" has to include a security-key verification, not just
  // aal2: a session elevated by a key stays at aal1 forever (0056), so
  // checking aal alone would read a twenty-minute-old session that is
  // falling back to its authenticator app as a brand-new sign-in, and
  // write a login_success that never happened into the trail the
  // recovery runbook tells the owner to read.
  const {
    data: { session: current },
  } = await db.auth.getSession();
  const { sessionIdFromToken } = await import("@/lib/auth/mfa-stepup");
  const currentSessionId = current?.access_token
    ? sessionIdFromToken(current.access_token)
    : null;
  const { hasSessionVerification } = await import("@/lib/webauthn/server");
  const wasStepUp =
    (await sessionIsAal2(db)) ||
    (currentSessionId
      ? await hasSessionVerification(currentSessionId, user.id)
      : false);

  const challenge = await db.auth.mfa.challenge({ factorId });
  if (challenge.error || !challenge.data) {
    console.warn("[mfa] login challenge failed", challenge.error?.message);
    return { ok: false, message: t("twoFactorSomethingWentWrong") };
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
