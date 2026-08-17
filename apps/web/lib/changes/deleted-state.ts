import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * What became of the people this page says were deleted.
 *
 * Every person-delete row used to carry "Find it in the trash →"
 * unconditionally, which is a claim the page never checked. It is wrong
 * in both directions the moment the trash moves on: after the owner
 * purges an entry, and — as happened on 2026-08-05 — when a delete
 * committed but its snapshot never survived, history kept pointing at a
 * trash bin that had nothing in it.
 *
 * Two small `in()` reads over at most PAGE_SIZE ids, both under the
 * caller's own RLS (deletion_audit and persons are member-readable), so
 * this adds no new access. Anything we can't establish falls back to
 * `unknown`, which renders as no hint at all rather than a wrong one.
 */
export async function deletedPersonStates(
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  treeId: string,
  rows: ChangeRow[]
): Promise<Record<string, DeletedPersonState>> {
  const ids = [
    ...new Set(
      rows
        .filter(
          (r) => r.entity_type === "person" && r.action === "delete" && r.person_id
        )
        .map((r) => r.person_id as string)
    ),
  ];
  if (ids.length === 0) return {};

  const [{ data: entries, error: entriesErr }, { data: alive, error: aliveErr }] =
    await Promise.all([
      db
        .from("deletion_audit")
        .select("original_person_id")
        .eq("tree_id", treeId)
        .is("restored_at", null)
        .in("original_person_id", ids),
      db.from("persons").select("id").eq("tree_id", treeId).in("id", ids),
    ]);
  if (entriesErr || aliveErr) return {};

  const inTrash = new Set(
    (entries ?? []).map((r) => (r as { original_person_id: string }).original_person_id)
  );
  const inTree = new Set((alive ?? []).map((r) => (r as { id: string }).id));

  return Object.fromEntries(
    ids.map((id) => [
      id,
      inTrash.has(id)
        ? "trash"
        : inTree.has(id)
          ? // Back in the tree: either restored from the trash, or
            // re-created under the same id, which restore does too.
            "restored"
          : "gone",
    ])
  );
}
