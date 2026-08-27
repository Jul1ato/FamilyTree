"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useT } from "@/lib/i18n/context";
import type { ReviewPlan } from "@/lib/records/plan";
import {
  confidenceBucket,
  explanationUsableIn,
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
import { DecidedFinds } from "./DecidedFinds";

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
  /** Hint ids with a live queue entry in RecordsWorkspace — rendered
   *  dimmed with a "Go to review" button instead of Review/Dismiss. */
  inReviewHintIds: Set<string>;
  /** Hint ids decideHint has actually confirmed 'accepted' for — dropped
   *  from the list entirely. Never optimistic: a failed decideHint or an
   *  apply of zero facts leaves a hint's id out of this set. */
  acceptedHintIds: Set<string>;
  onReview: (plan: ReviewPlan, hintId: string) => void;
  onJumpToReview: (hintId: string) => void;
}

export function FindsPanel({
  treeId,
  focus,
  initialHintId,
  initialHints,
  inReviewHintIds,
  acceptedHintIds,
  onReview,
  onJumpToReview,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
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

  // "Why this may fit" — requested lazily once the list is loaded, never
  // for a hint that already has one or one already in flight. hintsRef
  // lets the trigger effect below read the current list without taking
  // a `hints` dependency, which would re-fire on every merged answer.
  const hintsRef = useRef<HintListItem[]>(hints);
  useEffect(() => {
    hintsRef.current = hints;
  }, [hints]);
  // Keyed by locale as well as hint id: switching language leaves this
  // component mounted, and a hint already fetched in Dutch still needs
  // fetching in English (and vice versa).
  const explainRequested = useRef<Set<string>>(new Set());
  const requestKey = (id: string, forLocale: string) => `${forLocale}:${id}`;
  const [pendingExplain, setPendingExplain] = useState<Set<string>>(new Set());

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

  // A manual re-fetch — currently only DecidedFinds' Restore calls this,
  // once a hint moves back to 'new' and belongs in this list again. No
  // cancellation guard: unlike the mount effect above, nothing here races
  // an unmount or a scope change the way an initial load can.
  function refetch() {
    setLoaded(false);
    setError(null);
    const qs = scoped ? `?personId=${scoped}` : "";
    fetch(`/api/trees/${treeId}/hints${qs}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((body: { ok?: boolean; hints?: HintListItem[] }) => {
        setHints(body.ok ? (body.hints ?? []) : []);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }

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
      // The hint stays in the list — dimmed, via inReviewHintIds — until
      // it is actually decided. Removing it here (the old behaviour) is
      // exactly what made Review feel like it silently discarded the
      // find: the row vanished with no record of where it went.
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

  // Explaining finds: fetched lazily, batched by person (the explain
  // route wants full per-person context, not one hint at a time), and
  // silently — a background nicety failing is not something the
  // reviewer asked for and should never produce an error line.
  async function explainBatch(ids: string[]): Promise<boolean> {
    try {
      const res = await fetch(`/api/trees/${treeId}/hints/explain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hintIds: ids, locale }),
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; explanations?: Record<string, string> }
        | null;
      if (!body || body.ok !== true) return false;
      const explanations = body.explanations ?? {};
      if (Object.keys(explanations).length > 0) {
        setHints((prev) =>
          prev.map((h) =>
            explanations[h.id]
              ? { ...h, explanation: explanations[h.id], explanationLocale: locale }
              : h
          )
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  // The explain route caps at 4 person-groups / 24 hint ids per request
  // (app/api/trees/[treeId]/hints/explain/route.ts) — batching client-
  // side to the same shape means a big inbox costs a few sequential
  // requests instead of silently losing the overflow.
  async function runExplainBatches(need: HintListItem[]) {
    const byPerson = new Map<string, string[]>();
    for (const h of need) {
      if (!byPerson.has(h.personId)) byPerson.set(h.personId, []);
      byPerson.get(h.personId)!.push(h.id);
    }
    const batches: string[][] = [];
    let current: string[] = [];
    let currentGroups = 0;
    for (const ids of byPerson.values()) {
      if (currentGroups >= 4 || current.length + ids.length > 24) {
        if (current.length > 0) batches.push(current);
        current = [];
        currentGroups = 0;
      }
      current.push(...ids);
      currentGroups += 1;
    }
    if (current.length > 0) batches.push(current);

    // Claimed upfront so a re-render can't queue the same hints twice,
    // but marked PENDING one batch at a time: the batches run in
    // sequence, and marking them all at once shimmered the entire inbox
    // for as long as the last request took. A row that isn't being
    // fetched yet just renders without the placeholder.
    for (const id of batches.flat()) explainRequested.current.add(requestKey(id, locale));

    for (const ids of batches) {
      setPendingExplain((prev) => new Set([...prev, ...ids]));
      const ok = await explainBatch(ids);
      setPendingExplain((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      // Stopping here means the reviewer sees SOME explanations rather
      // than none, and nothing about this loop retries on its own — a
      // failed batch's ids stay marked requested, so a re-render never
      // hammers the route again for the same hints.
      if (!ok) break;
    }
  }

  // An explanation written in the other language is as good as missing:
  // it is stored on the row and read back by every finds view, so
  // leaving it in place shows a Dutch reader English prose forever. The
  // explain route applies the same rule server-side and regenerates.
  function needsExplaining(h: HintListItem): boolean {
    return (
      !explanationUsableIn(h.explanation, h.explanationLocale, locale) &&
      !explainRequested.current.has(requestKey(h.id, locale))
    );
  }

  // Fired once the list has loaded, for every visible non-weak hint that
  // has no explanation yet. Weak (collapsed-by-default) rows are
  // deliberately excluded — see onExplainRequest below, fired only when
  // a reviewer actually expands that group.
  useEffect(() => {
    if (!loaded) return;
    const need = hintsRef.current.filter(
      (h) =>
        !acceptedHintIds.has(h.id) &&
        needsExplaining(h) &&
        confidenceBucket(h.score) !== "weak"
    );
    if (need.length > 0) void runExplainBatches(need);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, locale]);

  function onExplainRequest(hintIds: string[]) {
    const need = hintsRef.current.filter(
      (h) => hintIds.includes(h.id) && needsExplaining(h)
    );
    if (need.length > 0) void runExplainBatches(need);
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

  // Accepted hints are dropped from the list entirely — same "decided,
  // done" treatment dismiss already gets, just confirmed instead of
  // optimistic. Everything still 'new', including whatever is currently
  // in review, stays visible: that is the whole point of no longer
  // filtering on click in review() above.
  const visible = hints.filter((h) => !acceptedHintIds.has(h.id));

  // A person-scoped visit (from someone's drawer) stays invisible both
  // while loading and once loaded empty — the same "most people have
  // nothing here" stance FindsSection takes. Checked against `visible`,
  // not `hints`, so a scoped view whose only hint just got accepted
  // disappears, while one whose only hint is still mid-review stays put.
  // Only the tree-wide inbox gets a loading skeleton and an empty state:
  // it is the page's own section rather than a narrow addition to
  // somebody's drawer, and a flash of an empty box there is a worse look
  // than a brief skeleton.
  if (scoped && (!loaded || visible.length === 0)) return null;

  const title = scoped ? t("findsSectionTitle") : t("findsInboxTitle");

  return (
    <div className="space-y-4">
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
        ) : visible.length === 0 ? (
          <p className="mt-3 rounded-md border border-dashed border-neutral-200 px-3 py-4 text-[13px] text-neutral-500">
            {t("findsEmpty")}
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            {groupHintsByPerson(visible).map((group) => (
              <PersonGroup
                key={group.personId}
                treeId={treeId}
                group={group}
                busyId={busyId}
                inReviewHintIds={inReviewHintIds}
                pendingExplain={pendingExplain}
                onReview={(id) => void review(id)}
                onDismiss={(id) => void dismiss(id)}
                onJumpToReview={onJumpToReview}
                onExplainRequest={onExplainRequest}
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

      {!scoped ? <DecidedFinds treeId={treeId} onRestored={refetch} /> : null}
    </div>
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
  inReviewHintIds,
  pendingExplain,
  onReview,
  onDismiss,
  onJumpToReview,
  onExplainRequest,
}: {
  treeId: string;
  group: PersonHintGroup;
  busyId: string | null;
  inReviewHintIds: Set<string>;
  pendingExplain: Set<string>;
  onReview: (hintId: string) => void;
  onDismiss: (hintId: string) => void;
  onJumpToReview: (hintId: string) => void;
  /** Weak matches are collapsed by default and deliberately excluded
   *  from the panel's own load-triggered explain batch — this fires
   *  only once a reviewer actually opens that group. */
  onExplainRequest: (hintIds: string[]) => void;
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
              inReview={inReviewHintIds.has(hint.id)}
              pending={pendingExplain.has(hint.id)}
              onReview={() => onReview(hint.id)}
              onDismiss={() => onDismiss(hint.id)}
              onJumpToReview={() => onJumpToReview(hint.id)}
            />
          ))}
        </ul>
      ) : null}

      {group.weakRows.length > 0 ? (
        <details
          className="mt-1.5"
          onToggle={(e) => {
            if (e.currentTarget.open) {
              onExplainRequest(group.weakRows.map((h) => h.id));
            }
          }}
        >
          <summary className="cursor-pointer text-xs text-neutral-500 underline underline-offset-2">
            {t("findsWeakGroup", { count: group.weakRows.length })}
          </summary>
          <ul className="mt-1.5 space-y-2">
            {group.weakRows.map((hint) => (
              <FindRow
                key={hint.id}
                hint={hint}
                busy={busyId === hint.id}
                inReview={inReviewHintIds.has(hint.id)}
                pending={pendingExplain.has(hint.id)}
                onReview={() => onReview(hint.id)}
                onDismiss={() => onDismiss(hint.id)}
                onJumpToReview={() => onJumpToReview(hint.id)}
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
  inReview,
  pending,
  onReview,
  onDismiss,
  onJumpToReview,
}: {
  hint: HintListItem;
  busy: boolean;
  /** Has a live queue entry in RecordsWorkspace — rendered dimmed with a
   *  single "Go to review" button instead of Review/Dismiss, so the row
   *  keeps telling the truth about where the find actually is instead of
   *  vanishing the moment Review is clicked. */
  inReview: boolean;
  /** An explanation request for this hint is in flight — renders a
   *  shimmer where the text will land. */
  pending: boolean;
  onReview: () => void;
  onDismiss: () => void;
  onJumpToReview: () => void;
}) {
  const t = useT();
  const bucket = confidenceBucket(hint.score);
  const { summary } = hint;

  return (
    <li
      className={[
        "rounded-md border border-neutral-200 px-3 py-2 text-[13px]",
        inReview ? "opacity-60" : "",
      ].join(" ")}
    >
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
            {inReview ? (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                {t("findsInReview")}
              </span>
            ) : null}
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
          {hint.explanation ? (
            <p
              className="mt-1 text-xs leading-relaxed text-neutral-600"
              title={t("findsExplainHint")}
            >
              <span className="font-medium text-neutral-700">{t("findsExplainLabel")}:</span>{" "}
              {hint.explanation}
            </p>
          ) : pending ? (
            // Two thin lines, the second short — the shape of the two or
            // three sentences that are coming. A single full-height block
            // here read as a broken image sitting in the middle of a row.
            <div className="mt-1.5 space-y-1" aria-hidden>
              <Skeleton className="h-2 w-full rounded-sm" />
              <Skeleton className="h-2 w-3/5 rounded-sm" />
            </div>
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
          {inReview ? (
            <button
              type="button"
              onClick={onJumpToReview}
              className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
            >
              {t("findsJumpToReview")} <span aria-hidden>↓</span>
            </button>
          ) : (
            <>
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
            </>
          )}
        </div>
      </div>
    </li>
  );
}
