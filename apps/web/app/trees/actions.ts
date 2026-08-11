"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { TreeImportSchema } from "@/lib/validation/schemas";

export type RenameTreeResult =
  | { ok: true; name: string }
  | { ok: false; message: string };

export type CreateEmptyTreeResult =
  | { ok: true; treeId: string }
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

/** Create a blank tree owned by the signed-in user, then open it. */
export async function createEmptyTree(
  formData: FormData
): Promise<void> {
  const name = String(formData.get("name") ?? "").trim();
  const parsed = TreeImportSchema.safeParse({ name });
  if (!parsed.success) {
    redirect(
      `/trees/new?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid name.")}`
    );
  }

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent("/trees/new")}`);
  }

  const { data: created, error } = await db
    .from("trees")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();

  if (error || !created) {
    redirect(
      `/trees/new?error=${encodeURIComponent(error?.message ?? "Could not create tree.")}&name=${encodeURIComponent(name)}`
    );
  }

  revalidatePath("/trees");
  redirect(`/t/${created.id as string}/start`);
}
