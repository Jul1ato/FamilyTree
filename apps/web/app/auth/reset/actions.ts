"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ResetResult =
  | { ok: true }
  | { ok: false; message: string };

export async function applyResetPassword(
  newPassword: string
): Promise<ResetResult> {
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return {
      ok: false,
      message: "Password must be at least 8 characters.",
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
