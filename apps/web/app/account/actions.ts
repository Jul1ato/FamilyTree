"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";

// ─── Change password ─────────────────────────────────────────────────
//
// Supabase's updateUser({password}) does NOT require the current
// password — anyone holding a valid session could rotate it. To match
// the standard "knows-the-current-password" guarantee, we first
// re-authenticate by signing in with email + current password (which
// errors on mismatch without changing session state on success), then
// call updateUser to apply the new password.

export type ChangePasswordResult =
  | { ok: true }
  | {
      ok: false;
      error: "wrong_current" | "weak_new" | "oauth_account" | "unknown";
      message: string;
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

  // Re-auth with the current password. signInWithPassword either
  // succeeds (returning the same session — harmless re-issue) or
  // returns invalid_credentials, which we surface as "wrong_current".
  const { error: reauthError } = await db.auth.signInWithPassword({
    email: user.email,
    password: parsed.data.current,
  });
  if (reauthError) {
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
      error: "wrong_password" | "invalid_email" | "same_email" | "oauth_account" | "rate_limited" | "unknown";
      message: string;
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

  const reauth = await db.auth.signInWithPassword({
    email: user.email,
    password: parsed.data.currentPassword,
  });
  if (reauth.error) {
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
