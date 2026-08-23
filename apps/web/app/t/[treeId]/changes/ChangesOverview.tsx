"use client";

import { useEffect, useState } from "react";
import { ChangesFeed } from "./ChangesFeed";
import { HeaderStats } from "./HeaderStats";
import { filterKey } from "@/lib/changes/filters";
import type { ChangesFilter } from "@/lib/changes/filters";
import type { ChangeActorRow, ChangeRow, DeletedPersonState } from "@/lib/changes/types";

/**
 * Owns actor/stats data across every filter navigation.
 *
 * `ChangesFeed` remounts on every filter change (keyed on
 * `filterKey(filter)`, below) — correct for the feed itself, which has
 * to reflect whatever the reader just filtered to. "Who has edited this
 * tree" is a different kind of data: it barely changes, and refetching
 * it as part of the page's own server render meant a second, unrelated
 * RPC firing on every single toolbar interaction — a search debounce
 * settling, a chip click, a period switch. That was pure waste, and on
 * real production traffic (a single isolated `EXPLAIN ANALYZE` doesn't
 * reproduce this) enough of it to make the page feel sluggish.
 *
 * This component sits ABOVE the feed's remount boundary and fetches
 * actors exactly once per tree, client-side, via
 * `/api/trees/{treeId}/changes/actors` — independent of `filter`
 * entirely, so exploring the toolbar no longer touches that RPC again.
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
        key={filterKey(filter)}
        treeId={treeId}
        filter={filter}
        since={since}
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
