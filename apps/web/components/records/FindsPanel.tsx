"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useT } from "@/lib/i18n/context";
import type { ReviewPlan } from "@/lib/records/plan";
import {
  confidenceBucket,
  groupHintsByPerson,
  type HintListItem,
  type PersonHintGroup,
} from "@/lib/records/hint-display";
import {
  hintConfidenceClasses,
  hintConfidenceLabel,
  hintConfidenceTitle,
} from "@/lib/records/labels";
import { decideHint } from "@/app/t/[treeId]/records/actions";
import { errorText } from "./RecordScanUploader";
import { Skeleton } from "@/components/ui/Skeleton";

// The inbox door: what Vondsten's nightly scan already found, waiting on
// a human. Focus-scoped when a deceased person is on screen (their finds
// first), tree-wide by person otherwise — the same "focus narrows, never
// widens" shape EnrichPanel already has, just for a list instead of a
// search button.
//
// Review hydrates the hint into a ReviewPlan through the resolve route
// (no AI) and hands it to the workspace's own queue — from there it is
// reviewed exactly like a scan or a search hit, because that is what it
// now is. Dismiss never opens the queue at all; it is the quick "not
// this one" a reviewer can do without leaving the list.

export type { HintListItem } from "@/lib/records/hint-display";

interface Props {
  treeId: string;
  /** Deceased persons only get a scoped list; anyone else falls back to
   *  the tree-wide inbox — the same gate EnrichPanel uses. */
  focus: { id: string; name: string; deceased: boolean } | null;
  /** Opened from a specific badge — resolves straight into the queue. */
  initialHintId?: string | null;
  /** Server-rendered first page — lets the list render at first paint
   *  instead of behind a client fetch. Undefined/null falls back to the
   *  original fetch-on-mount behaviour. */
  initialHints?: HintListItem[] | null;
  onReview: (plan: ReviewPlan, hintId: string) => void;
}

export function FindsPanel({ treeId, focus, initialHintId, initialHints, onReview }: Props) {
  const t = useT();
  const scoped = focus && focus.deceased ? focus.id : null;

  // The first render's scope decides whether initialHints still applies:
  // a scope change (a different focus person) must always refetch, but
  // the initial mount for the scope it was rendered with should not.
  const initialScope = useRef(scoped);
  const [hints, setHints] = useState<HintListItem[]>(initialHints ?? []);
  const [loaded, setLoaded] = useState(initialHints != null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoResolved = useRef<string | null>(null);

  useEffect(() => {
    if (initialHints != null && initialScope.current === scoped) {
      initialScope.current = scoped;
      return;
    }
    initialScope.current = scoped;

    let cancelled = false;
    setLoaded(false);
    setError(null);
    const qs = scoped ? `?personId=${scoped}` : "";
    fetch(`/api/trees/${treeId}/hints${qs}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((body: { ok?: boolean; hints?: HintListItem[] }) => {
        if (cancelled) return;
        setHints(body.ok ? (body.hints ?? []) : []);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeId, scoped]);

  async function review(hintId: string) {
    setBusyId(hintId);
    setError(null);
    try {
      const res = await fetch(`/api/trees/${treeId}/hints/${hintId}/resolve`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; plan?: ReviewPlan }
        | null;
      if (!body || body.ok !== true || !body.plan) {
        setError(errorText(t, body?.error, res.status));
        return;
      }
      setHints((prev) => prev.filter((h) => h.id !== hintId));
      onReview(body.plan, hintId);
    } catch {
      setError(t("findsResolveFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function dismiss(hintId: string) {
    setBusyId(hintId);
    setError(null);
    const result = await decideHint(treeId, hintId, "dismissed");
    setBusyId(null);
    if (result.ok) {
      setHints((prev) => prev.filter((h) => h.id !== hintId));
    } else {
      setError(result.message);
    }
  }

  // Fires once the list has loaded and only for the id it was asked for
  // — a stale initialHintId (already reviewed elsewhere, or gone from a
  // re-render) must never re-trigger.
  useEffect(() => {
    if (!initialHintId || !loaded) return;
    if (autoResolved.current === initialHintId) return;
    if (!hints.some((h) => h.id === initialHintId)) return;
    autoResolved.current = initialHintId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void review(initialHintId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialHintId, loaded, hints]);

  // A person-scoped visit (from someone's drawer) stays invisible both
  // while loading and once loaded empty — the same "most people have
  // nothing here" stance FindsSection takes. Only the tree-wide inbox
  // gets a loading skeleton and an empty state: it is the page's own
  // section rather than a narrow addition to somebody's drawer, and a
  // flash of an empty box there is a worse look than a brief skeleton.
  if (scoped && (!loaded || hints.length === 0)) return null;

  const title = scoped ? t("findsSectionTitle") : t("findsInboxTitle");

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>
      <p className="mt-1 text-xs text-neutral-500">{t("findsInboxIntro")}</p>
      {!scoped ? <HowToRead /> : null}

      {!loaded ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : hints.length === 0 ? (
        <p className="mt-3 rounded-md border border-dashed border-neutral-200 px-3 py-4 text-[13px] text-neutral-500">
          {t("findsEmpty")}
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {groupHintsByPerson(hints).map((group) => (
            <PersonGroup
              key={group.personId}
              treeId={treeId}
              group={group}
              busyId={busyId}
              onReview={(id) => void review(id)}
              onDismiss={(id) => void dismiss(id)}
            />
          ))}
        </div>
      )}

      {error ? (
        <p role="status" className="mt-3 text-[13px] text-red-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function HowToRead() {
  const t = useT();
  const buckets = ["strong", "good", "possible", "weak"] as const;
  return (
    <details className="mt-1.5 text-xs">
      <summary className="cursor-pointer text-neutral-500 underline underline-offset-2">
        {t("findsHowToReadTitle")}
      </summary>
      <ul className="mt-1.5 space-y-1 text-neutral-600">
        {buckets.map((b) => (
          <li key={b} className="flex items-start gap-1.5">
            <span
              className={`mt-px shrink-0 rounded px-1.5 py-0.5 text-[11px] ${hintConfidenceClasses(b)}`}
            >
              {hintConfidenceLabel(b, t)}
            </span>
            <span>{hintConfidenceTitle(b, t)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function PersonGroup({
  treeId,
  group,
  busyId,
  onReview,
  onDismiss,
}: {
  treeId: string;
  group: PersonHintGroup;
  busyId: string | null;
  onReview: (hintId: string) => void;
  onDismiss: (hintId: string) => void;
}) {
  const t = useT();
  const count = group.rows.length + group.weakRows.length;

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <p className="min-w-0 text-[13px] font-medium text-neutral-900">
          <Link
            href={`/t/${treeId}/tree-v6/${group.personId}`}
            className="underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-800"
          >
            {group.personName}
          </Link>
          {group.birthYear ? (
            <span className="ml-1.5 text-xs font-normal text-neutral-500">
              {t("findsBornYear", { year: group.birthYear })}
            </span>
          ) : null}
        </p>
        <span className="text-xs text-neutral-400">
          {count === 1 ? t("findsGroupCountOne") : t("findsGroupCount", { count })}
        </span>
      </div>

      {group.rows.length > 0 ? (
        <ul className="mt-1.5 space-y-2">
          {group.rows.map((hint) => (
            <FindRow
              key={hint.id}
              hint={hint}
              busy={busyId === hint.id}
              onReview={() => onReview(hint.id)}
              onDismiss={() => onDismiss(hint.id)}
            />
          ))}
        </ul>
      ) : null}

      {group.weakRows.length > 0 ? (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-xs text-neutral-500 underline underline-offset-2">
            {t("findsWeakGroup", { count: group.weakRows.length })}
          </summary>
          <ul className="mt-1.5 space-y-2">
            {group.weakRows.map((hint) => (
              <FindRow
                key={hint.id}
                hint={hint}
                busy={busyId === hint.id}
                onReview={() => onReview(hint.id)}
                onDismiss={() => onDismiss(hint.id)}
              />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function FindRow({
  hint,
  busy,
  onReview,
  onDismiss,
}: {
  hint: HintListItem;
  busy: boolean;
  onReview: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const bucket = confidenceBucket(hint.score);
  const { summary } = hint;

  return (
    <li className="rounded-md border border-neutral-200 px-3 py-2 text-[13px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-neutral-900">
              {summary.eventtype || summary.sourcetype}
            </span>
            <span
              title={hintConfidenceTitle(bucket, t)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${hintConfidenceClasses(bucket)}`}
            >
              {hintConfidenceLabel(bucket, t)}
            </span>
            {hint.alsoFor.length > 0 ? (
              <span
                title={t("findsSameRecordAs", { name: hint.alsoFor.join(", ") })}
                className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600"
              >
                ⧉
              </span>
            ) : null}
          </div>
          {summary.eventplace ? (
            <p className="mt-0.5 text-xs text-neutral-600">{summary.eventplace}</p>
          ) : null}
          <p className="mt-0.5 text-xs text-neutral-500">
            {[summary.sourcetype, summary.archive].filter(Boolean).join(" · ")}
            {summary.sourcetype || summary.archive ? " · " : ""}
            <a
              href={hint.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-neutral-800"
            >
              {t("findsViewOriginal")} <span aria-hidden>↗</span>
            </a>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onReview}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("findsReview")}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            disabled={busy}
            className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("findsDismiss")}
          </button>
        </div>
      </div>
    </li>
  );
}
