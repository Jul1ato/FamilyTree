import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import type { ChangeRow } from "@/lib/changes/types";

/**
 * Avatar URLs for the people named on a page of change rows.
 *
 * One `in()` read under the caller's own RLS, same shape as
 * `deletedPersonStates`: a person the caller can't see simply isn't in
 * the result, so this can never surface a hidden person's photo next to
 * a row list_tree_changes has already hidden from them.
 */
export async function personAvatarUrls(
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  treeId: string,
  rows: ChangeRow[]
): Promise<Record<string, string | null>> {
  const ids = [
    ...new Set(
      rows
        .flatMap((r) => [r.person_id, r.related_person_id])
        .filter((id): id is string => !!id)
    ),
  ];
  if (ids.length === 0) return {};

  const { data, error } = await db
    .from("persons")
    .select("id, avatar_path")
    .eq("tree_id", treeId)
    .in("id", ids);
  if (error || !data) return {};

  return Object.fromEntries(
    (data as { id: string; avatar_path: string | null }[]).map((p) => [
      p.id,
      avatarPublicUrl(p.avatar_path),
    ])
  );
}
