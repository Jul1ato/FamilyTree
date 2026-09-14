"use client";

import { useCallback, useMemo } from "react";
import {useSessionQuery} from "@/lib/query/provider";
import {readJson} from "@/lib/query/store";
import { buildGrid, type ActivityDay } from "@/lib/members/activity";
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
  const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
  const loader=useCallback((signal:AbortSignal)=>readJson<{days:ActivityDay[]}>(`/api/trees/${treeId}/members/${userId}/activity?tz=${encodeURIComponent(tz)}`,signal),[treeId,userId,tz]);
  const {data,error}=useSessionQuery('member-activity',{userId,tz},loader);
  const grid=useMemo(()=>data?buildGrid(data.days,treeCreated,memberSince,new Date()):null,[data,treeCreated,memberSince]);
  if(error&&!data)return null;

  return (
    <div className="space-y-3">
      <MemberStatsRow grid={grid} />
      <ContributionGrid grid={grid} />
    </div>
  );
}
