"use client";

import { useLocale, useT } from "@/lib/i18n/context";
import { Skeleton } from "@/components/ui/Skeleton";
import { monthLabels, type ContributionGrid as Grid } from "@/lib/members/activity";

// The contribution grid itself — hand-drawn SVG rects rather than a
// chart library, the same shape PrintSheetMap already draws: a fixed
// cell-and-gap pitch with the fill carrying the value.
//
// Purely presentational. The fetch (and the buildGrid() call, which
// needs the reader's own timezone) lives one level up in
// MemberActivityPanel, which is also where the stats row's numbers come
// from — one fetch feeding both rather than two components each
// reaching for the same data.

/** Stone palette, matching PrintSheetMap's grid and the app's greys.
 *  Index is the level from levelFor(). */
const FILLS = ["#f0eeea", "#d8e7d8", "#a8cfa8", "#6aad6a", "#3d7d3d"];

const CELL = 11;
const GAP = 3;
const PITCH = CELL + GAP;

export function ContributionGrid({ grid }: { grid: Grid | null }) {
  const t = useT();
  const { locale } = useLocale();

  if (!grid) {
    // Same height the real grid will take, so the page doesn't jump when
    // it lands.
    return <Skeleton className="h-[132px] w-full rounded-lg" />;
  }

  const width = grid.weeks.length * PITCH - GAP;
  const height = 7 * PITCH - GAP;
  const months = monthLabels(grid.weeks, locale);

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-neutral-900">
          {t("profileActivityTitle")}
        </h3>
        <p className="text-xs text-neutral-500">
          {grid.total === 1
            ? t("profileActivityCountOne")
            : t("profileActivityCount", { count: grid.total })}
        </p>
      </div>

      {/* Scrolls on a narrow window rather than squashing the squares —
          a heatmap with sub-pixel cells is unreadable. */}
      <div className="mt-3 overflow-x-auto">
        <svg
          width={width}
          height={height + 16}
          role="img"
          aria-label={t("profileActivityAria", {
            count: grid.total,
            days: grid.activeDays,
          })}
          className="block"
        >
          {months.map((m) => (
            <text
              key={`${m.index}-${m.label}`}
              x={m.index * PITCH}
              y={8}
              className="fill-neutral-400"
              style={{ fontSize: 9 }}
            >
              {m.label}
            </text>
          ))}
          {grid.weeks.map((week, w) =>
            week.map((cell, d) =>
              cell.day === null ? null : (
                <rect
                  key={cell.day}
                  x={w * PITCH}
                  y={16 + d * PITCH}
                  width={CELL}
                  height={CELL}
                  rx={2}
                  fill={FILLS[cell.level]}
                >
                  {/* A native tooltip: no JS, works on the server pass,
                      and screen readers get the summary from aria-label
                      above rather than 370 individual squares. */}
                  <title>
                    {cell.count === 1
                      ? t("profileActivityDayOne", { date: cell.day })
                      : t("profileActivityDay", {
                          count: cell.count,
                          date: cell.day,
                        })}
                  </title>
                </rect>
              )
            )
          )}
        </svg>
      </div>

      <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-neutral-400">
        <span>{t("profileActivityLess")}</span>
        {FILLS.map((fill, i) => (
          <span
            key={i}
            aria-hidden
            className="inline-block h-2.5 w-2.5 rounded-[2px]"
            style={{ backgroundColor: fill }}
          />
        ))}
        <span>{t("profileActivityMore")}</span>
      </div>
    </section>
  );
}
