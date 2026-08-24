"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { ChangesList } from "./ChangesList";
import { ChangesToolbar } from "./ChangesToolbar";
import { loadOlderChanges } from "./actions";
import {
  appendOlder,
  mergeDeletedState,
  reconcileRefresh,
} from "@/lib/changes/merge";
import { isFilterActive } from "@/lib/changes/filters";
import type { ChangesFilter } from "@/lib/changes/filters";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeActorRow, ChangeRow, DeletedPersonState } from "@/lib/changes/types";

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
 * cache to mishandle. A filter change is different — it's a genuinely
 * new view of the feed, so ChangesToolbar navigates it through the
 * router, and this component itself remounts (page.tsx keys it on
 * `filterKey(filter)`), which is what lets the accumulated rows below
 * simply start over for the new filter instead of needing to be reset
 * by hand.
 */
export function ChangesFeed({
  treeId,
  filter,
  since,
  canWrite,
  canSeeMedical,
  initialRows,
  initialDeletedState,
  initialAvatarUrls,
  actors,
}: {
  treeId: string;
  filter: ChangesFilter;
  /** The period filter's `range` preset resolved to a fixed instant, once, by the page. */
  since: string | null;
  canWrite: boolean;
  canSeeMedical: boolean;
  initialRows: ChangeRow[];
  initialDeletedState: Record<string, DeletedPersonState>;
  initialAvatarUrls: Record<string, string | null>;
  actors: ChangeActorRow[];
}) {
  const t = useT();
  const [rows, setRows] = useState(initialRows);
  const [deletedState, setDeletedState] = useState(initialDeletedState);
  const [avatarUrls, setAvatarUrls] = useState(initialAvatarUrls);
  const [hasMore, setHasMore] = useState(initialRows.length === CHANGES_PAGE_SIZE);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedMore, setLoadedMore] = useState(false);

  // How far down the day headings have to stick.
  //
  // The toolbar and the headings are both sticky inside the tree
  // layout's scroll pane, and the toolbar wins on z-index — so a heading
  // pinned at `top: 0` scrolls in behind it and is simply never seen.
  // The toolbar measures itself (it owns that element, and wrapping a
  // sticky element in a div sized to it would leave it nowhere to
  // travel); this only holds the number and hands it down.
  //
  // Starts at 0, which is what both the server pass and the first client
  // pass render, so there is nothing for hydration to disagree about.
  const [toolbarH, setToolbarH] = useState(0);

  // The only way `initialRows` / `initialDeletedState` change identity is
  // a `router.refresh()` (the Revert button) re-rendering the Server
  // Component above with a fresh page 1 — it never remounts this
  // component, so the pages already loaded here have to reconcile against
  // it instead of being replaced by it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows((prev) => reconcileRefresh(initialRows, prev));
    setDeletedState((prev) => mergeDeletedState(prev, initialDeletedState));
    setAvatarUrls((prev) => ({ ...prev, ...initialAvatarUrls }));
    // Once load-more has run, `hasMore` reflects a page further than page
    // 1 — re-deriving it from the fresh page 1's length alone would hide
    // a load-more button that a later page already proved exists.
    setHasMore((prev) =>
      loadedMore ? prev : initialRows.length === CHANGES_PAGE_SIZE
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRows, initialDeletedState, initialAvatarUrls]);

  async function loadMore() {
    if (pending || rows.length === 0) return;
    setPending(true);
    setError(null);
    const last = rows[rows.length - 1];
    const res = await loadOlderChanges(
      treeId,
      {
        person: filter.person,
        actor: filter.actor,
        category: filter.category,
        q: filter.q,
        since,
      },
      last.created_at,
      last.id
    );
    setPending(false);
    if (!res.ok) {
      setError(t("changesLoadFailed"));
      return;
    }
    setRows((prev) => appendOlder(prev, res.rows));
    setDeletedState((prev) => mergeDeletedState(prev, res.deletedState));
    setAvatarUrls((prev) => ({ ...prev, ...res.avatarUrls }));
    setHasMore(res.rows.length === CHANGES_PAGE_SIZE);
    setLoadedMore(true);
  }

  return (
    <>
      <ChangesToolbar
        filter={filter}
        actors={actors}
        canSeeMedical={canSeeMedical}
        resultCount={rows.length}
        hasMore={hasMore}
        onHeightChange={setToolbarH}
      />

      <div className="mt-4">
        <ChangesList
          treeId={treeId}
          rows={rows}
          personId={filter.person}
          activeActor={filter.actor}
          canWrite={canWrite}
          deletedState={deletedState}
          avatarUrls={avatarUrls}
          hasActiveFilters={isFilterActive(filter) || Boolean(filter.person)}
          stickyOffset={toolbarH}
        />
      </div>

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
