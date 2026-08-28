"use client";

import { useT } from "@/lib/i18n/context";
import type { ContributionGrid as Grid } from "@/lib/members/activity";

// Three headline numbers above the heatmap — the Skool-style stat row,
// built from numbers buildGrid() already computes rather than a new
// query: `total` and `activeDays` are the grid's own tallies, and
// `busiest` (already used to scale the heatmap's shading) doubles as
// "best day" here.

export function MemberStatsRow({ grid }: { grid: Grid | null }) {
  const t = useT();

  const tiles = [
    { label: t("profileStatsContributions"), value: grid?.total },
    { label: t("profileStatsActiveDays"), value: grid?.activeDays },
    { label: t("profileStatsBusiest"), value: grid?.busiest },
  ];

  return (
    <div className="grid grid-cols-3 gap-3">
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className="rounded-lg border border-neutral-200 bg-white p-3 text-center"
        >
          <div className="text-xl font-semibold text-neutral-900">
            {tile.value ?? "–"}
          </div>
          <div className="mt-0.5 text-xs text-neutral-500">{tile.label}</div>
        </div>
      ))}
    </div>
  );
}
