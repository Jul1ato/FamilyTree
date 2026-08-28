"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { verifyPasswordWithoutSession } from "@/lib/auth/verify-password";
import { requireMfaStepUp } from "@/lib/auth/mfa-stepup";

// ─── Change password ─────────────────────────────────────────────────
//
// Supabase's updateUser({password}) does NOT require the current
// password — anyone holding a valid session could rotate it. To match
// the standard "knows-the-current-password" guarantee, we check the
// current password against a throwaway client (see
// lib/auth/verify-password.ts: doing it on the request's own client
// would re-issue the session at AAL1), then call updateUser.
//
// A password change is also a full account takeover if the session was
// stolen, so accounts with a second factor must have verified it in the
// last 15 minutes. Accounts without one are unaffected — 2FA stays
// optional.

export type ChangePasswordResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "wrong_current"
        | "weak_new"
        | "oauth_account"
        | "mfa_verify"
        | "unknown";
      message: string;
      /** Only on "mfa_verify": where to go to satisfy the gate. */
      redirectTo?: string;
    };

const ChangePasswordSchema = z.object({
  current: z.string().min(1, "Enter your current password."),
  next: z
    .string()
    .min(
      MIN_PASSWORD_LENGTH,
      `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`
    ),
});

export async function changePassword(
  current: string,
  next: string
): Promise<ChangePasswordResult> {
  const parsed = ChangePasswordSchema.safeParse({ current, next });
  if (!parsed.success) {
    return {
      ok: false,
      error: "weak_new",
      message: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !user.email) {
    return {
      ok: false,
      error: "unknown",
      message: "Not signed in.",
    };
  }
  if ((user.app_metadata?.provider ?? "email") !== "email") {
    return {
      ok: false,
      error: "oauth_account",
      message:
        "This account signs in via an external provider; change your password there.",
    };
  }

  // Reject known-breached passwords before re-auth, so a bad choice is
  // caught without an unnecessary sign-in round trip. Fails open if HIBP
  // is unreachable (see lib/auth/pwned-password.ts).
  const { rejectIfPwned } = await import("@/lib/auth/pwned-password");
  const pwnedMessage = await rejectIfPwned(parsed.data.next);
  if (pwnedMessage) {
    return { ok: false, error: "weak_new", message: pwnedMessage };
  }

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

  const knowsCurrent = await verifyPasswordWithoutSession(
    user.email,
    parsed.data.current
  );
  if (!knowsCurrent) {
    return {
      ok: false,
      error: "wrong_current",
      message: "Current password is incorrect.",
    };
  }

  const { error: updateError } = await db.auth.updateUser({
    password: parsed.data.next,
  });
  if (updateError) {
    return {
      ok: false,
      error: "weak_new",
      message: updateError.message,
    };
  }

  return { ok: true };
}

// ─── Change email ────────────────────────────────────────────────────
//
// Supabase's updateUser({email}) sends a confirmation link to the NEW
// address (and, with double_confirm_changes enabled in config.toml,
// also notifies the OLD address). The change does not take effect
// until the link is clicked. Same re-auth pattern as change-password.

export type ChangeEmailResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "wrong_password"
        | "invalid_email"
        | "same_email"
        | "oauth_account"
        | "mfa_verify"
        | "rate_limited"
        | "unknown";
      message: string;
      redirectTo?: string;
    };

const ChangeEmailSchema = z.object({
  newEmail: z.string().trim().toLowerCase().email("Enter a valid email."),
  currentPassword: z.string().min(1, "Enter your current password."),
});

export async function changeEmail(
  newEmail: string,
  currentPassword: string
): Promise<ChangeEmailResult> {
  const parsed = ChangeEmailSchema.safeParse({ newEmail, currentPassword });
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_email",
      message: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !user.email) {
    return { ok: false, error: "unknown", message: "Not signed in." };
  }
  if ((user.app_metadata?.provider ?? "email") !== "email") {
    return {
      ok: false,
      error: "oauth_account",
      message:
        "This account signs in via an external provider; change your email there.",
    };
  }
  if (parsed.data.newEmail === user.email.toLowerCase()) {
    return {
      ok: false,
      error: "same_email",
      message: "That's already your current email.",
    };
  }

  // Same two guards as change-password: an email change is a takeover
  // primitive (it moves where password resets are delivered).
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

  const knowsPassword = await verifyPasswordWithoutSession(
    user.email,
    parsed.data.currentPassword
  );
  if (!knowsPassword) {
    return {
      ok: false,
      error: "wrong_password",
      message: "Current password is incorrect.",
    };
  }

  const { error: updateError } = await db.auth.updateUser({
    email: parsed.data.newEmail,
  });
  if (updateError) {
    if (updateError.code === "over_email_send_rate_limit") {
      return {
        ok: false,
        error: "rate_limited",
        message: "Too many email changes recently. Please try again in about an hour.",
      };
    }
    return { ok: false, error: "unknown", message: updateError.message };
  }

  return { ok: true };
}

export type UpdateDisplayNameResult =
  | { ok: true; displayName: string | null }
  | { ok: false; message: string };

const DisplayNameSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(60, "Display name is too long (max 60 characters).")
    .nullable(),
});

export async function updateDisplayName(
  raw: string | null
): Promise<UpdateDisplayNameResult> {
  // Empty / whitespace-only input clears the display name (NULL in DB)
  // so the UI falls back to email. This is a deliberate UX choice — we
  // don't want to force users to invent something.
  const trimmed = raw?.trim() ?? "";
  const parsed = DisplayNameSchema.safeParse({
    displayName: trimmed === "" ? null : trimmed,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Invalid display name.",
    };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, message: "Not signed in." };
  }

  const { error } = await db
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("id", user.id);

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath("/account");
  return { ok: true, displayName: parsed.data.displayName };
}

export type UpdateAboutMeResult =
  | { ok: true; bio: string | null; location: string | null }
  | { ok: false; message: string };

const AboutMeSchema = z.object({
  bio: z.string().trim().max(280, "Bio is too long (max 280 characters).").nullable(),
  location: z
    .string()
    .trim()
    .max(80, "Location is too long (max 80 characters).")
    .nullable(),
});

/**
 * Bio and location, saved together: they're one "about me" card on
 * screen, so one Save button and one round trip. Empty/whitespace-only
 * clears a field to NULL, the same convention updateDisplayName uses.
 */
export async function updateAboutMe(
  rawBio: string | null,
  rawLocation: string | null
): Promise<UpdateAboutMeResult> {
  const bio = rawBio?.trim() ?? "";
  const location = rawLocation?.trim() ?? "";
  const parsed = AboutMeSchema.safeParse({
    bio: bio === "" ? null : bio,
    location: location === "" ? null : location,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Invalid input.",
    };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, message: "Not signed in." };
  }

  const { error } = await db
    .from("profiles")
    .update({
      bio: parsed.data.bio,
      location: parsed.data.location,
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath("/account");
  return { ok: true, bio: parsed.data.bio, location: parsed.data.location };
}

// ─── Profile photo ───────────────────────────────────────────────────

export type AvatarResult =
  | { ok: true; avatarUrl: string | null }
  | { ok: false; message: string };

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Your own face, for the roster and your profile page.
 *
 * The path is `{userId}/avatar-{ts}.{ext}` and the storage policy keys
 * write permission off that first segment, so this cannot upload as
 * anyone else even if the id were tampered with — the database refuses
 * it rather than trusting the caller. The timestamp is the same trick
 * person avatars use: a stable filename leaves the browser serving the
 * old picture after a replace, and a format change orphans the old
 * object.
 */
export async function uploadAvatar(formData: FormData): Promise<AvatarResult> {
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { ok: false, message: "No file provided." };
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return { ok: false, message: "File too large (max 5 MB)." };
  }
  if (!AVATAR_TYPES.includes(file.type)) {
    return { ok: false, message: "Only JPEG, PNG, or WebP images are allowed." };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const ext =
    file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const storagePath = `${user.id}/avatar-${Date.now()}.${ext}`;

  const { data: prev } = await db
    .from("profiles")
    .select("avatar_path")
    .eq("id", user.id)
    .maybeSingle();
  const previousPath = (prev?.avatar_path as string | null | undefined) ?? null;

  const bytes = await file.arrayBuffer();
  const { error: uploadErr } = await db.storage
    .from("member-avatars")
    .upload(storagePath, bytes, { contentType: file.type, upsert: true });
  if (uploadErr) {
    return { ok: false, message: uploadErr.message };
  }

  const { error } = await db
    .from("profiles")
    .update({ avatar_path: storagePath, updated_at: new Date().toISOString() })
    .eq("id", user.id);
  if (error) {
    return { ok: false, message: error.message };
  }

  // Only after the new file is referenced — an orphaned object costs a
  // few kilobytes, a missing one costs the reader their picture.
  if (previousPath && previousPath !== storagePath) {
    await db.storage.from("member-avatars").remove([previousPath]);
  }

  revalidatePath("/account");
  return { ok: true, avatarUrl: `/api/member-avatars/${storagePath}` };
}

export async function removeAvatar(): Promise<AvatarResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };

  const { data: prev } = await db
    .from("profiles")
    .select("avatar_path")
    .eq("id", user.id)
    .maybeSingle();
  const previousPath = (prev?.avatar_path as string | null | undefined) ?? null;

  const { error } = await db
    .from("profiles")
    .update({ avatar_path: null, updated_at: new Date().toISOString() })
    .eq("id", user.id);
  if (error) return { ok: false, message: error.message };

  if (previousPath) {
    await db.storage.from("member-avatars").remove([previousPath]);
  }

  revalidatePath("/account");
  return { ok: true, avatarUrl: null };
}
