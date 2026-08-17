"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { deletedPersonStates } from "@/lib/changes/deleted-state";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";
import logger from "@/lib/logger";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LoadOlderChangesResult =
  | { ok: true; rows: ChangeRow[]; deletedState: Record<string, DeletedPersonState> }
  | { ok: false; error: "validation" | "forbidden" | "unknown" };

/**
 * The next page of `list_tree_changes`, fetched in place instead of via a
 * `?before=` URL. Link navigation to a cursor URL used to reset the
 * page's scroll to the top and, in production only, could be served the
 * prefetch cache's page-1 entry (search params are excluded from the
 * non-FULL cache key) — this action sidesteps both by never navigating.
 *
 * The RPC gates on membership itself (raising 42501 for outsiders), so
 * there is no service-role client here — same as the initial page load.
 */
export async function loadOlderChanges(
  treeId: string,
  personId: string | null,
  beforeCreated: string,
  beforeId: string
): Promise<LoadOlderChangesResult> {
  if (!UUID_RE.test(treeId) || !UUID_RE.test(beforeId)) {
    return { ok: false, error: "validation" };
  }
  if (personId !== null && !UUID_RE.test(personId)) {
    return { ok: false, error: "validation" };
  }
  // Postgres timestamps carry microseconds; beforeCreated must be the raw
  // string the previous row came with, never round-tripped through
  // `new Date().toISOString()`, which truncates to milliseconds and would
  // silently skip rows sharing that millisecond.
  if (Number.isNaN(Date.parse(beforeCreated))) {
    return { ok: false, error: "validation" };
  }

  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("list_tree_changes", {
    p_tree_id: treeId,
    p_person_id: personId,
    p_before_created: beforeCreated,
    p_before_id: beforeId,
    p_limit: CHANGES_PAGE_SIZE,
  });

  if (error) {
    if (error.code === "42501") {
      return { ok: false, error: "forbidden" };
    }
    logger.error({ err: error, treeId }, "loadOlderChanges: rpc failed");
    return { ok: false, error: "unknown" };
  }

  const rows = (data ?? []) as ChangeRow[];
  const deletedState = await deletedPersonStates(db, treeId, rows);
  return { ok: true, rows, deletedState };
}
