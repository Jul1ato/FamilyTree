"use client";

import { useEffect, useState } from "react";
import { ChangesFeed } from "./ChangesFeed";
import { HeaderStats } from "./HeaderStats";
import type { ChangesFilter } from "@/lib/changes/filters";
import type { ChangeActorRow, ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * Owns actor/stats data for the whole page.
 *
 * "Who has edited this tree" barely changes, and fetching it as part of
 * the page's own server render meant an unrelated tree-wide GROUP BY
 * firing on every toolbar interaction — a search debounce settling, a
 * chip click, a period switch. This component fetches it exactly once
 * per tree, client-side, via `/api/trees/{treeId}/changes/actors`,
 * independent of the filter entirely.
 *
 * The feed below is no longer keyed on the filter: it applies filters
 * itself now, in place, so remounting it on every chip click (which
 * threw away the rendered list and the toolbar with it) is exactly the
 * cost that made filtering feel slow.
 */
export function ChangesOverview({
  treeId,
  filter,
  since,
  canWrite,
  canSeeMedical,
  initialRows,
  initialDeletedState,
  initialAvatarUrls,
}: {
  treeId: string;
  filter: ChangesFilter;
  since: string | null;
  canWrite: boolean;
  canSeeMedical: boolean;
  initialRows: ChangeRow[];
  initialDeletedState: Record<string, DeletedPersonState>;
  initialAvatarUrls: Record<string, string | null>;
}) {
  const [actors, setActors] = useState<ChangeActorRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/trees/${treeId}/changes/actors`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { actors?: ChangeActorRow[] } | null) => {
        if (!cancelled && body?.actors) setActors(body.actors);
      })
      .catch(() => {
        // Silent — the header strip and actor dropdown just show no
        // data, the same graceful degrade the RPC error used to produce
        // when this call was server-side.
      });
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  return (
    <>
      <HeaderStats actors={actors} />
      <ChangesFeed
        treeId={treeId}
        initialFilter={filter}
        initialSince={since}
        canWrite={canWrite}
        canSeeMedical={canSeeMedical}
        initialRows={initialRows}
        initialDeletedState={initialDeletedState}
        initialAvatarUrls={initialAvatarUrls}
        actors={actors}
      />
    </>
  );
}
