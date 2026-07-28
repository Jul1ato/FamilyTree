"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// ─── 2FA / MFA (TOTP) ────────────────────────────────────────────────
//
// Supabase's MFA workflow has three stages:
//   1. enroll() returns a draft factor (unverified) + QR/secret.
//   2. challenge() opens a verification window.
//   3. verify(code) consumes the challenge; the factor flips to
//      "verified" and the session elevates to AAL2.
//
// Unverified drafts linger if the user navigates away mid-flow, so
// we sweep them on every fresh enrollment.

export type MfaFactor = {
  id: string;
  status: "verified" | "unverified";
  friendlyName: string | null;
  createdAt: string;
};

export async function listMfaFactors(): Promise<MfaFactor[]> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.auth.mfa.listFactors();
  if (error || !data) return [];
  return data.all
    .filter((f) => f.factor_type === "totp")
    .map((f) => ({
      id: f.id,
      status: f.status as MfaFactor["status"],
      friendlyName: f.friendly_name ?? null,
      createdAt: f.created_at,
    }));
}

export type MfaEnrollResult =
  | {
      ok: true;
      factorId: string;
      qrCodeSvg: string;
      secret: string;
    }
  | { ok: false; message: string };

export async function mfaStartEnrollment(): Promise<MfaEnrollResult> {
  const db = await createSupabaseServerClient();

  // Drop any half-finished drafts from previous attempts so the user
  // doesn't accumulate orphan factors.
  const existing = await db.auth.mfa.listFactors();
  if (existing.data) {
    const drafts = existing.data.all.filter(
      (f) => f.factor_type === "totp" && f.status === "unverified"
    );
    for (const f of drafts) {
      await db.auth.mfa.unenroll({ factorId: f.id });
    }
  }

  const { data, error } = await db.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Authenticator (${new Date().toISOString().slice(0, 10)})`,
  });
  if (error || !data) {
    return { ok: false, message: error?.message ?? "Could not start enrollment." };
  }
  return {
    ok: true,
    factorId: data.id,
    qrCodeSvg: data.totp.qr_code,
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
  const cleaned = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(cleaned)) {
    return { ok: false, message: "Enter the 6-digit code from your app." };
  }
  const db = await createSupabaseServerClient();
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
    return { ok: false, message: verify.error.message };
  }
  revalidatePath("/account");
  return { ok: true };
}

export async function mfaDisable(
  factorId: string,
  currentPassword: string
): Promise<MfaVerifyResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !user.email) {
    return { ok: false, message: "Not signed in." };
  }

  // Re-auth before stripping a security factor — same pattern as
  // change-password. Anyone with a session can hit unenroll otherwise,
  // which would defeat the point of 2FA.
  const reauth = await db.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (reauth.error) {
    return { ok: false, message: "Current password is incorrect." };
  }

  const { error } = await db.auth.mfa.unenroll({ factorId });
  if (error) {
    return { ok: false, message: error.message };
  }
  revalidatePath("/account");
  return { ok: true };
}

// Used by the login MFA challenge page.
export async function mfaVerifyChallenge(
  factorId: string,
  code: string,
  next = "/trees"
): Promise<MfaVerifyResult & { redirectTo?: string }> {
  const cleaned = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(cleaned)) {
    return { ok: false, message: "Enter the 6-digit code from your app." };
  }
  const db = await createSupabaseServerClient();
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
    return { ok: false, message: verify.error.message };
  }
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { ok: true, redirectTo: "/trees" };
  const { resolvePostAuthDestination } = await import(
    "@/lib/auth/post-auth-destination"
  );
  const redirectTo = await resolvePostAuthDestination(db, user.id, next);
  return { ok: true, redirectTo };
}
