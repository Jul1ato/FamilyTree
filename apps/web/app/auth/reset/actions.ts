"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";

export type ResetResult =
  | { ok: true }
  | { ok: false; message: string };

export async function applyResetPassword(
  newPassword: string
): Promise<ResetResult> {
  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  }

  // Reject known-breached passwords (see lib/auth/pwned-password.ts).
  // Fails open if HIBP is unreachable.
  const { rejectIfPwned } = await import("@/lib/auth/pwned-password");
  const pwnedMessage = await rejectIfPwned(newPassword);
  if (pwnedMessage) {
    return { ok: false, message: pwnedMessage };
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return {
      ok: false,
      message: "Your reset session has expired. Request a new link.",
    };
  }

  const { error } = await db.auth.updateUser({ password: newPassword });
  if (error) {
    return { ok: false, message: error.message };
  }
  return { ok: true };
}
