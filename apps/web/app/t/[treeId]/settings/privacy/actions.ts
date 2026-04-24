"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type UnhidePersonResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "not_found" | "unknown";
      message: string;
    };

// Flip hidden=false on a single person. The BEFORE UPDATE trigger on
// persons (see 0017_person_hidden.sql) enforces can_manage_privacy
// server-side, so we don't re-check it here — a forbidden call comes
// back as a 42501 from the DB.
export async function unhidePerson(
  treeId: string,
  personId: string
): Promise<UnhidePersonResult> {
  const db = await createSupabaseServerClient();

  const { error, count } = await db
    .from("persons")
    .update({ hidden: false }, { count: "exact" })
    .eq("id", personId)
    .eq("tree_id", treeId)
    .eq("hidden", true);

  if (error) {
    if (error.code === "42501") {
      return {
        ok: false,
        error: "forbidden",
        message: "Only owners and admins can change person visibility.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      error: "not_found",
      message: "Person is already visible, or no longer exists.",
    };
  }
  return { ok: true };
}
