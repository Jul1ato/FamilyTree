"use client";

import { useLocale, useT } from "@/lib/i18n/context";
import { relativeTime } from "@/lib/changes/time";
import type { ChangeActorRow } from "@/lib/changes/types";

/**
 * A compact "what has this tree seen" strip above the toolbar — the
 * thing a reader lands on before they've typed anything into the search
 * box. Derived entirely from `list_tree_change_actors` (0073), which is
 * gated exactly like the feed itself, so these numbers never say more
 * than the rows below them are allowed to show.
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
    <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2 rounded-md border border-neutral-200 bg-white px-4 py-3">
      <Stat label={t("changesStatTotal")} value={total.toLocaleString(locale)} />
      <Stat label={t("changesStatContributors")} value={contributors.toLocaleString(locale)} />
      {lastAt ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            {t("changesStatLastActivity")}
          </span>
          <time
            dateTime={lastAt}
            title={new Date(lastAt).toLocaleString(locale)}
            className="text-[13px] font-medium tabular-nums text-neutral-800"
            // Relative wording is computed against "now", which differs
            // between the server render and the browser by design — see
            // the identical note on Timestamp in ChangesList.tsx.
            suppressHydrationWarning
          >
            {relativeTime(new Date(lastAt), locale)}
          </time>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="text-[13px] font-medium tabular-nums text-neutral-800">{value}</span>
    </div>
  );
}
