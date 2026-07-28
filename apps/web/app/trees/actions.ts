"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RenameTreeResult =
  | { ok: true; name: string }
  | { ok: false; message: string };

export async function renameTree(
  treeId: string,
  name: string
): Promise<RenameTreeResult> {
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, message: "Name cannot be empty." };
  }
  if (trimmed.length > 120) {
    return { ok: false, message: "Name is too long (max 120 characters)." };
  }
  if (
    typeof treeId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(treeId)
  ) {
    return { ok: false, message: "Invalid tree." };
  }

  const { getSessionUser } = await import("@/lib/supabase/session-user");
  const { db, user } = await getSessionUser();
  if (!user) return { ok: false, message: "You must be signed in." };

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();

  const { data: tree } = await db
    .from("trees")
    .select("owner_id")
    .eq("id", treeId)
    .maybeSingle();

  const isOwner =
    membership?.role === "owner" || tree?.owner_id === user.id;
  if (!isOwner) {
    return { ok: false, message: "Only the tree owner can rename this tree." };
  }

  const { data: updated, error } = await db
    .from("trees")
    .update({ name: trimmed })
    .eq("id", treeId)
    .select("name")
    .maybeSingle();

  if (error) return { ok: false, message: error.message };
  if (!updated) return { ok: false, message: "Tree not found." };

  revalidateTag(`tree:${treeId}`);
  revalidatePath("/trees");
  revalidatePath(`/t/${treeId}`);
  return { ok: true, name: updated.name as string };
}
