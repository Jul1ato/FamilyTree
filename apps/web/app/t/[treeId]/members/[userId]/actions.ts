"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SetPersonLinkResult =
  | { ok: true }
  | { ok: false; error: "taken" | "invalid" | "unknown"; message: string };

/**
 * Link (or, with null, unlink) the caller's own account to a person node
 * in this tree. All the validation lives in set_my_person_link (0077) —
 * this only shapes its errors for the UI: 23505 means someone else
 * already claimed that person, 22023 means the id isn't a person in this
 * tree (a stale picker result, most likely).
 */
export async function setPersonLink(
  treeId: string,
  personId: string | null
): Promise<SetPersonLinkResult> {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return { ok: false, error: "unknown", message: "Not signed in." };
  }

  const { error } = await db.rpc("set_my_person_link", {
    p_tree_id: treeId,
    p_person_id: personId,
  });

  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: "taken",
        message: "That person is already linked to another member.",
      };
    }
    if (error.code === "22023") {
      return {
        ok: false,
        error: "invalid",
        message: "That person could not be found in this tree.",
      };
    }
    return { ok: false, error: "unknown", message: error.message };
  }

  revalidatePath(`/t/${treeId}/members/${user.id}`);
  return { ok: true };
}
