"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { deletedPersonStates } from "@/lib/changes/deleted-state";
import { entityKindsFor, validateResolvedFilter } from "@/lib/changes/filters";
import type { ResolvedChangesFilter } from "@/lib/changes/filters";
import { personAvatarUrls } from "@/lib/changes/person-avatars";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";
import logger from "@/lib/logger";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LoadOlderChangesResult =
  | {
      ok: true;
      rows: ChangeRow[];
      deletedState: Record<string, DeletedPersonState>;
      avatarUrls: Record<string, string | null>;
    }
  | { ok: false; error: "validation" | "forbidden" | "unknown" };

/**
 * A page of `list_tree_changes`, fetched in place instead of via a URL.
 *
 * Two callers, one query. "Oudere wijzigingen" passes the last row it
 * holds as a cursor; a FILTER change passes null for both cursor
 * arguments and gets page 1 of the new view. Filtering used to be a
 * router navigation, which re-rendered the whole page — the feed
 * remounted, the toolbar with it (losing the caret mid-search), and the
 * route's loading.tsx replaced everything with skeletons — for a query
 * that reads a few hundred rows. Fetching it here instead keeps the
 * rendered feed on screen and simply swaps its rows.
 *
 * Link navigation to a cursor URL used to reset the page's scroll to the
 * top and, in production only, could be served the prefetch cache's
 * page-1 entry (search params are excluded from the non-FULL cache key)
 * — this action sidesteps both by never navigating.
 *
 * The RPC gates on membership itself (raising 42501 for outsiders), so
 * there is no service-role client here — same as the initial page load.
 *
 * `filter` is re-validated here even though the browser's own toolbar
 * only ever produces well-formed values — a server action is a boundary
 * the toolbar's JavaScript doesn't have to have run to reach, so a
 * malformed field is rejected outright rather than silently dropped
 * (which would widen the query the reader thinks they're paging
 * through). `filter.since` is the fixed instant the page resolved a
 * period preset to, forwarded verbatim — recomputing "last 24 hours"
 * from `range` on every click would let the window creep forward a few
 * seconds each page.
 */
export async function loadOlderChanges(
  treeId: string,
  filter: ResolvedChangesFilter,
  beforeCreated: string | null,
  beforeId: string | null
): Promise<LoadOlderChangesResult> {
  if (!UUID_RE.test(treeId)) {
    return { ok: false, error: "validation" };
  }
  // Both null means "the first page of this filter". A half-cursor is a
  // caller bug, not a first page — rejected rather than silently widened
  // into one.
  const firstPage = beforeCreated === null && beforeId === null;
  if (!firstPage) {
    if (beforeId === null || !UUID_RE.test(beforeId)) {
      return { ok: false, error: "validation" };
    }
    // Postgres timestamps carry microseconds; beforeCreated must be the
    // raw string the previous row came with, never round-tripped through
    // `new Date().toISOString()`, which truncates to milliseconds and
    // would silently skip rows sharing that millisecond.
    if (beforeCreated === null || Number.isNaN(Date.parse(beforeCreated))) {
      return { ok: false, error: "validation" };
    }
  }
  const resolved = validateResolvedFilter(filter);
  if (!resolved) {
    return { ok: false, error: "validation" };
  }

  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("list_tree_changes", {
    p_tree_id: treeId,
    p_person_id: resolved.person,
    p_before_created: beforeCreated,
    p_before_id: beforeId,
    p_limit: CHANGES_PAGE_SIZE,
    p_actor: resolved.actor,
    p_kinds: entityKindsFor(resolved.category),
    p_from: resolved.since,
    p_q: resolved.q,
  });

  if (error) {
    if (error.code === "42501") {
      return { ok: false, error: "forbidden" };
    }
    logger.error({ err: error, treeId }, "loadOlderChanges: rpc failed");
    return { ok: false, error: "unknown" };
  }

  const rows = (data ?? []) as ChangeRow[];
  const [deletedState, avatarUrls] = await Promise.all([
    deletedPersonStates(db, treeId, rows),
    personAvatarUrls(db, treeId, rows),
  ]);
  return { ok: true, rows, deletedState, avatarUrls };
}
