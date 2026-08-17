"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { ChangesList } from "./ChangesList";
import { loadOlderChanges } from "./actions";
import {
  appendOlder,
  mergeDeletedState,
  reconcileRefresh,
} from "@/lib/changes/merge";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * Owns the accumulated feed across load-more clicks.
 *
 * "Oudere wijzigingen" used to be a `<Link>` to a `?before=…` URL — App
 * Router resets a navigated segment's scroll to the top on every click,
 * and in production the prefetch cache aliases that URL onto the plain
 * `/changes` entry (search params are excluded from its non-FULL cache
 * key), so the click could re-render page 1 instead of the next page.
 * Fetching in place through a server action and appending to local state
 * sidesteps both: there is no navigation for the router or the prefetch
 * cache to mishandle.
 */
export function ChangesFeed({
  treeId,
  personId,
  canWrite,
  initialRows,
  initialDeletedState,
}: {
  treeId: string;
  personId: string | null;
  canWrite: boolean;
  initialRows: ChangeRow[];
  initialDeletedState: Record<string, DeletedPersonState>;
}) {
  const t = useT();
  const [rows, setRows] = useState(initialRows);
  const [deletedState, setDeletedState] = useState(initialDeletedState);
  const [hasMore, setHasMore] = useState(initialRows.length === CHANGES_PAGE_SIZE);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedMore, setLoadedMore] = useState(false);

  // The only way `initialRows` / `initialDeletedState` change identity is
  // a `router.refresh()` (the Revert button) re-rendering the Server
  // Component above with a fresh page 1 — it never remounts this
  // component, so the pages already loaded here have to reconcile against
  // it instead of being replaced by it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows((prev) => reconcileRefresh(initialRows, prev));
    setDeletedState((prev) => mergeDeletedState(prev, initialDeletedState));
    // Once load-more has run, `hasMore` reflects a page further than page
    // 1 — re-deriving it from the fresh page 1's length alone would hide
    // a load-more button that a later page already proved exists.
    setHasMore((prev) =>
      loadedMore ? prev : initialRows.length === CHANGES_PAGE_SIZE
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRows, initialDeletedState]);

  async function loadMore() {
    if (pending || rows.length === 0) return;
    setPending(true);
    setError(null);
    const last = rows[rows.length - 1];
    const res = await loadOlderChanges(treeId, personId, last.created_at, last.id);
    setPending(false);
    if (!res.ok) {
      setError(t("changesLoadFailed"));
      return;
    }
    setRows((prev) => appendOlder(prev, res.rows));
    setDeletedState((prev) => mergeDeletedState(prev, res.deletedState));
    setHasMore(res.rows.length === CHANGES_PAGE_SIZE);
    setLoadedMore(true);
  }

  return (
    <>
      <ChangesList
        treeId={treeId}
        rows={rows}
        personId={personId}
        canWrite={canWrite}
        deletedState={deletedState}
      />

      {hasMore || loadedMore || error ? (
        <div className="mt-4 flex flex-col items-center gap-2 text-xs">
          {hasMore ? (
            <button
              type="button"
              onClick={loadMore}
              disabled={pending}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50 disabled:opacity-50"
            >
              {pending ? t("working") : `${t("changesOlder")} ↓`}
            </button>
          ) : loadedMore ? (
            <p className="text-neutral-500">{t("changesNoOlder")}</p>
          ) : null}
          {error ? <p className="text-red-700">{error}</p> : null}
        </div>
      ) : null}
    </>
  );
}
