"use client";

import type { ReactNode } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { relativeTime } from "@/lib/changes/time";
import type { ChangeActorRow } from "@/lib/changes/types";

/**
 * A "what has this tree seen" bar above the toolbar — the thing a reader
 * lands on before they've typed anything into the search box. Derived
 * entirely from `list_tree_change_actors` (0073), which is gated exactly
 * like the feed itself, so these numbers never say more than the rows
 * below them are allowed to show.
 *
 * Laid out as equal columns with hairline dividers rather than a row of
 * left-clustered pairs: three short values inside a full-width card
 * leave two thirds of it empty, which reads as an unfinished box rather
 * than a considered one. The number is also the thing being looked up,
 * so it carries the weight and the caption sits above it in small caps.
 */
export function HeaderStats({ actors }: { actors: ChangeActorRow[] }) {
  const t = useT();
  const { locale } = useLocale();

  if (actors.length === 0) return null;

  const total = actors.reduce((sum, a) => sum + Number(a.change_count), 0);
  // The null-actor bucket (a deleted account) counts toward the total —
  // those edits happened — but isn't a "contributor" to list.
  const contributors = actors.filter((a) => a.actor_id !== null).length;
  const lastAt = actors.reduce<string | null>(
    (max, a) => (max === null || a.last_at > max ? a.last_at : max),
    null
  );

  return (
    <dl
      className={`mb-5 grid divide-x divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
        lastAt ? "grid-cols-3" : "grid-cols-2"
      }`}
    >
      <Stat label={t("changesStatTotal")}>{total.toLocaleString(locale)}</Stat>
      <Stat label={t("changesStatContributors")}>
        {contributors.toLocaleString(locale)}
      </Stat>
      {lastAt ? (
        <Stat label={t("changesStatLastActivity")}>
          <time
            dateTime={lastAt}
            title={new Date(lastAt).toLocaleString(locale)}
            // Relative wording is computed against "now", which differs
            // between the server render and the browser by design — see
            // the identical note on Timestamp in ChangesList.tsx.
            suppressHydrationWarning
          >
            {relativeTime(new Date(lastAt), locale)}
          </time>
        </Stat>
      ) : null}
    </dl>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </dt>
      <dd className="mt-1.5 truncate text-lg font-semibold leading-none tabular-nums text-neutral-900">
        {children}
      </dd>
    </div>
  );
}
