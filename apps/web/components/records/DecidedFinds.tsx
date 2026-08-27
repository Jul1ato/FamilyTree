"use client";

import { useRef, useState, type SyntheticEvent } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import {
  confidenceBucket,
  explanationUsableIn,
  type DecidedHintItem,
} from "@/lib/records/hint-display";
import {
  hintConfidenceClasses,
  hintConfidenceLabel,
  hintConfidenceTitle,
} from "@/lib/records/labels";
import { restoreHint } from "@/app/t/[treeId]/records/actions";
import { Skeleton } from "@/components/ui/Skeleton";

// The other half of "it just disappears, not even in history": every
// decision made on a find now has somewhere to be found again, not just
// a third-person sentence in the change feed. Collapsed and fetched
// lazily on first expand — most Records visits never open this, and
// paying for the query (plus a service-role profile read for decider
// names) on every visit would be waste for a section almost nobody
// looks at.

export function DecidedFinds({
  treeId,
  onRestored,
}: {
  treeId: string;
  /** Fires after a successful Restore, so the caller can refetch the
   *  inbox above — the restored hint belongs there now. */
  onRestored?: () => void;
}) {
  const t = useT();
  const [items, setItems] = useState<DecidedHintItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Guards the fetch to the FIRST expand — collapsing and reopening
  // should not re-query, same shape as RecordsWorkspace's own guards.
  const fetched = useRef(false);

  async function onToggle(e: SyntheticEvent<HTMLDetailsElement>) {
    if (!e.currentTarget.open || fetched.current) return;
    fetched.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/trees/${treeId}/hints?view=decided`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; hints?: DecidedHintItem[] }
        | null;
      if (!body || body.ok !== true) {
        setFailed(true);
      } else {
        setItems(body.hints ?? []);
      }
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  function dropRow(id: string) {
    setItems((prev) => (prev ? prev.filter((h) => h.id !== id) : prev));
    onRestored?.();
  }

  return (
    <details
      className="rounded-lg border border-neutral-200 bg-white p-4"
      onToggle={(e) => void onToggle(e)}
    >
      <summary className="cursor-pointer text-sm font-semibold text-neutral-900">
        {t("findsDecidedTitle")}
      </summary>

      {loading ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : failed ? (
        <p className="mt-3 text-[13px] text-red-700">{t("findsDecidedLoadFailed")}</p>
      ) : items && items.length === 0 ? (
        <p className="mt-3 rounded-md border border-dashed border-neutral-200 px-3 py-4 text-[13px] text-neutral-500">
          {t("findsDecidedEmpty")}
        </p>
      ) : items ? (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <DecidedRow
              key={item.id}
              treeId={treeId}
              item={item}
              onRestored={() => dropRow(item.id)}
            />
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function DecidedRow({
  treeId,
  item,
  onRestored,
}: {
  treeId: string;
  item: DecidedHintItem;
  onRestored: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bucket = confidenceBucket(item.score);
  const { summary } = item;

  async function onRestore() {
    setBusy(true);
    setError(null);
    const result = await restoreHint(treeId, item.id);
    setBusy(false);
    if (result.ok) {
      onRestored();
    } else {
      setError(result.message || t("findsRestoreFailed"));
    }
  }

  return (
    <li className="rounded-md border border-neutral-200 px-3 py-2 text-[13px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-neutral-900">{item.personName}</span>
            <span className="text-neutral-400" aria-hidden>
              ·
            </span>
            <span className="text-neutral-700">
              {summary.eventtype || summary.sourcetype}
            </span>
            <span
              title={hintConfidenceTitle(bucket, t)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${hintConfidenceClasses(bucket)}`}
            >
              {hintConfidenceLabel(bucket, t)}
            </span>
            <span
              className={[
                "rounded px-1.5 py-0.5 text-[11px] font-medium",
                item.status === "accepted"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-neutral-100 text-neutral-600",
              ].join(" ")}
            >
              {item.status === "accepted"
                ? t("findsDecidedAccepted")
                : t("findsDecidedDismissed")}
            </span>
          </div>
          {summary.eventplace ? (
            <p className="mt-0.5 text-xs text-neutral-600">{summary.eventplace}</p>
          ) : null}
          {explanationUsableIn(item.explanation, item.explanationLocale, locale) ? (
            <p className="mt-0.5 text-xs leading-relaxed text-neutral-500">
              {item.explanation}
            </p>
          ) : null}
          <p className="mt-0.5 text-xs text-neutral-500">
            {[summary.sourcetype, summary.archive].filter(Boolean).join(" · ")}
            {summary.sourcetype || summary.archive ? " · " : ""}
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-neutral-800"
            >
              {t("findsViewOriginal")} <span aria-hidden>↗</span>
            </a>
          </p>
          <p className="mt-0.5 text-xs text-neutral-400">
            {item.decidedByMe ? t("changesYou") : item.decidedByName || t("changesSomeone")}
            {" · "}
            {new Date(item.decidedAt).toLocaleDateString(locale)}
          </p>
          {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
        </div>
        {item.status === "dismissed" ? (
          <button
            type="button"
            onClick={() => void onRestore()}
            disabled={busy}
            className="shrink-0 rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("findsRestore")}
          </button>
        ) : null}
      </div>
    </li>
  );
}
