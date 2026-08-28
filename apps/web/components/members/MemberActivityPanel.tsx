"use client";

import { useEffect, useState } from "react";
import { buildGrid, type ActivityDay, type ContributionGrid as Grid } from "@/lib/members/activity";
import { MemberStatsRow } from "./MemberStatsRow";
import { ContributionGrid } from "./ContributionGrid";

// Owns the one fetch behind both the stats row and the heatmap, so a
// profile page view costs one round trip to member_activity_days, not
// two. Fetched here rather than passed down from the server for the
// reason ContributionGrid used to state itself: the squares are calendar
// days and only the browser knows the reader's timezone.
export function MemberActivityPanel({
  treeId,
  userId,
  treeCreated,
  memberSince,
}: {
  treeId: string;
  userId: string;
  treeCreated: string | null;
  memberSince: string | null;
}) {
  const [grid, setGrid] = useState<Grid | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

    fetch(
      `/api/trees/${treeId}/members/${userId}/activity?tz=${encodeURIComponent(tz)}`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { days?: ActivityDay[] } | null) => {
        if (cancelled) return;
        if (!body?.days) {
          setFailed(true);
          return;
        }
        setGrid(buildGrid(body.days, treeCreated, memberSince, new Date()));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [treeId, userId, treeCreated, memberSince]);

  if (failed) return null;

  return (
    <div className="space-y-3">
      <MemberStatsRow grid={grid} />
      <ContributionGrid grid={grid} />
    </div>
  );
}
