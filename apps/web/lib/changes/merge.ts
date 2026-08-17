import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * Append a load-more page to the rows already on screen.
 *
 * The keyset cursor is strictly-older, so a fetched page can't overlap an
 * earlier one under normal operation — the dedupe is belt-and-braces
 * against a double click landing two in-flight requests on the same
 * cursor, and against React StrictMode's double effect invocation. On a
 * shared id the row already on screen wins: it's the one the reader has
 * been looking at.
 */
export function appendOlder(current: ChangeRow[], fetched: ChangeRow[]): ChangeRow[] {
  const seen = new Set(current.map((r) => r.id));
  const fresh = fetched.filter((r) => !seen.has(r.id));
  return [...current, ...fresh];
}

/**
 * Reconcile a `router.refresh()` (the Revert button) against the rows
 * already accumulated by load-more.
 *
 * `fresh` is the server's current page 1 — it wins on any id it shares
 * with `accumulated` (a joined name or revert state can have changed),
 * and anything in `accumulated` that isn't in `fresh` is the older tail
 * page 1 doesn't cover. Order stays newest-first throughout: the
 * change_log trigger only ever stamps `now()`, so a row already on screen
 * never becomes newer than one that arrives later.
 */
export function reconcileRefresh(
  fresh: ChangeRow[],
  accumulated: ChangeRow[]
): ChangeRow[] {
  const freshIds = new Set(fresh.map((r) => r.id));
  const tail = accumulated.filter((r) => !freshIds.has(r.id));
  return [...fresh, ...tail];
}

/** Newer lookups win — a revert can flip a row from "trash" to "restored". */
export function mergeDeletedState(
  older: Record<string, DeletedPersonState>,
  newer: Record<string, DeletedPersonState>
): Record<string, DeletedPersonState> {
  return { ...older, ...newer };
}
