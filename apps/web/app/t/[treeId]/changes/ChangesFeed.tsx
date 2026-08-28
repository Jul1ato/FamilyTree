"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import { ChangesList } from "./ChangesList";
import { ChangesToolbar } from "./ChangesToolbar";
import { loadOlderChanges } from "./actions";
import {
  appendOlder,
  mergeDeletedState,
  reconcileRefresh,
} from "@/lib/changes/merge";
import {
  filterKey,
  filterToSearchParams,
  isFilterActive,
  parseChangesSearchParams,
  rangeSince,
} from "@/lib/changes/filters";
import type { ChangesFilter } from "@/lib/changes/filters";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeActorRow, ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * Owns the feed: the filter, the rows, and everything that changes them.
 *
 * "Oudere wijzigingen" used to be a `<Link>` to a `?before=…` URL — App
 * Router resets a navigated segment's scroll to the top on every click,
 * and in production the prefetch cache aliases that URL onto the plain
 * `/changes` entry (search params are excluded from its non-FULL cache
 * key), so the click could re-render page 1 instead of the next page.
 * Fetching in place through a server action and appending to local state
 * sidesteps both: there is no navigation for the router or the prefetch
 * cache to mishandle.
 *
 * FILTERING now works the same way, and for the same kind of reason. It
 * used to be a router navigation: every chip click and every settled
 * search keystroke re-rendered the whole page — the RPC, the membership
 * lookup, the deleted-state and avatar reads, in two dependent waves —
 * then remounted this component and the toolbar with it. On a table this
 * size (a few hundred rows) none of that is query time; it is round
 * trips and re-rendering, and the reader got no acknowledgement at all
 * while it happened, because `router.push` outside a transition simply
 * pauses. Now a filter change swaps rows in place, keeps the toolbar
 * mounted (so the caret stays in the search box), and shows itself
 * working.
 *
 * The URL is still written, so a link is still shareable and a reload
 * still reproduces the view — via `history.pushState`, which App Router
 * supports natively and which does NOT re-run the server. Back still
 * undoes one filter: `popstate` re-reads the URL and refetches.
 */
export function ChangesFeed({
  treeId,
  initialFilter,
  initialSince,
  canWrite,
  canSeeMedical,
  initialRows,
  initialDeletedState,
  initialAvatarUrls,
  actors,
}: {
  treeId: string;
  initialFilter: ChangesFilter;
  /** The period filter's `range` preset resolved to a fixed instant, once, by the page. */
  initialSince: string | null;
  canWrite: boolean;
  canSeeMedical: boolean;
  initialRows: ChangeRow[];
  initialDeletedState: Record<string, DeletedPersonState>;
  initialAvatarUrls: Record<string, string | null>;
  actors: ChangeActorRow[];
}) {
  const t = useT();
  const [filter, setFilter] = useState(initialFilter);
  // Resolved when a filter is applied and then forwarded verbatim, so
  // paging three deep never picks up a later "now" than the first page
  // did — the same doctrine the page follows for its own first render.
  const [since, setSince] = useState(initialSince);
  const [filtering, setFiltering] = useState(false);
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
  //
  // Guarded on the filter: the server renders whatever the URL says, and
  // since a client-side filter change writes that URL, the two normally
  // agree. If they ever don't — a refresh racing a filter change — the
  // server's page 1 is for a different question than the one on screen,
  // and merging the two lists would silently mix them.
  useEffect(() => {
    if (filterKey(initialFilter) !== filterKey(filter)) return;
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

  // Only the newest filter request may write to the feed. Typing runs
  // the debounce repeatedly, and answers can land out of order — an
  // earlier, broader result arriving late would otherwise overwrite the
  // narrower one the reader is actually looking at.
  const requestSeq = useRef(0);

  async function applyFilter(
    next: Partial<ChangesFilter>,
    opts?: { replace?: boolean }
  ) {
    const merged: ChangesFilter = { ...filter, ...next };
    if (filterKey(merged) === filterKey(filter)) return;

    const nextSince = merged.range ? rangeSince(merged.range, new Date()) : null;
    setFilter(merged);
    setSince(nextSince);
    setError(null);
    setFiltering(true);

    // The URL follows the view so a reload or a shared link reproduces
    // it. pushState/replaceState rather than the router: App Router
    // supports them for search-param changes and, unlike router.push,
    // they do not re-run the server render this fetch is replacing.
    const qs = filterToSearchParams(merged).toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (opts?.replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);

    const seq = ++requestSeq.current;
    const res = await loadOlderChanges(
      treeId,
      {
        person: merged.person,
        actor: merged.actor,
        category: merged.category,
        q: merged.q,
        since: nextSince,
      },
      null,
      null
    );
    if (seq !== requestSeq.current) return;

    setFiltering(false);
    if (!res.ok) {
      setError(t("changesLoadFailed"));
      return;
    }
    // A filter is a new question, so its answer REPLACES the feed rather
    // than merging into it — the accumulated older pages belong to the
    // filter that asked for them.
    setRows(res.rows);
    setDeletedState(res.deletedState);
    setAvatarUrls(res.avatarUrls);
    setHasMore(res.rows.length === CHANGES_PAGE_SIZE);
    setLoadedMore(false);
  }

  // Back and forward move between filter states without leaving the
  // page, which is what the pushState above buys — but only if the feed
  // catches up with the URL the browser just restored.
  useEffect(() => {
    function onPopState() {
      const fromUrl = parseChangesSearchParams(
        Object.fromEntries(new URLSearchParams(window.location.search))
      );
      if (filterKey(fromUrl) === filterKey(filter)) return;
      // Already the URL the browser restored, so nothing more to write.
      void applyFilter(fromUrl, { replace: true });
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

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
        onChange={(next, opts) => void applyFilter(next, opts)}
        onHeightChange={setToolbarH}
      />

      {/* Dimmed rather than replaced by skeletons: the rows underneath
          are still the honest answer to the previous question, and a
          filter that lands in a moment should not blank the page on its
          way in. `aria-busy` is what says "working" to a screen reader,
          since there is no visible spinner to read. */}
      <div
        className={`mt-4 transition-opacity duration-150 ${
          filtering ? "pointer-events-none opacity-50" : ""
        }`}
        aria-busy={filtering}
      >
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
