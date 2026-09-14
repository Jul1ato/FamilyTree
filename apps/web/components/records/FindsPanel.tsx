"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryScope, useSessionQuery, invalidateQueries } from "@/lib/query/provider";
import { readJson } from "@/lib/query/store";
import { useLocale, useT } from "@/lib/i18n/context";
import {
  confidenceBucket,
  explanationUsableIn,
  groupHintsByPerson,
  HINT_EXPLAIN_MAX_GROUPS,
  HINT_EXPLAIN_MAX_IDS,
  type HintListItem,
  type PersonHintGroup,
} from "@/lib/records/hint-display";
import {
  hintConfidenceClasses,
  hintConfidenceLabel,
  hintConfidenceTitle,
} from "@/lib/records/labels";
import { decideHint } from "@/app/t/[treeId]/records/actions";
import { Skeleton } from "@/components/ui/Skeleton";
import { groupSupportingSources } from "@/lib/records/facts";
import { useRecordsRevision } from "./useRecordsRevision";
import { SupportingSources, FactSummary } from "./SupportingSources";
import { DecidedFinds } from "./DecidedFinds";

// The inbox door: what Vondsten's nightly scan already found, waiting on
// a human. Focus-scoped when a deceased person is on screen (their finds
// first), tree-wide by person otherwise — the same "focus narrows, never
// widens" shape EnrichPanel already has, just for a list instead of a
// search button.
//
// Review only ASKS: the workspace owns the resolve call, so it can open
// its dialog on the click and show the wait inside it. This panel used
// to make that call itself, which meant several seconds where the only
// feedback was one dimmed button — the "I have to wait a long time
// before I can click Review" complaint. Dismiss stays here; it is the
// quick "not this one" a reviewer can do without leaving the list.

export type { HintListItem } from "@/lib/records/hint-display";

interface Props {
  treeId: string;
  /** Deceased persons only get a scoped list; anyone else falls back to
   *  the tree-wide inbox — the same gate EnrichPanel uses. */
  focus: { id: string; name: string; deceased: boolean } | null;
  /** Show the "nothing here" line in a person-scoped list instead of
   *  rendering nothing at all. Off by default — a drawer-sized list
   *  most people have nothing in should stay invisible — but on in the
   *  review-only overlay, where an empty body would otherwise leave a
   *  titled white box behind the dialog. */
  showEmptyState?: boolean;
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
  /** Asks the workspace to review this hint. The workspace owns the
   *  resolve call and opens its dialog immediately, so this panel no
   *  longer waits on a network round trip before anything visible
   *  happens — that wait was the whole "Review does nothing" complaint. */
  onReviewRequest: (hintId: string) => void;
  onJumpToReview: (hintId: string) => void;
}

export function FindsPanel({
  treeId,
  focus,
  showEmptyState = false,
  initialHints,
  inReviewHintIds,
  acceptedHintIds,
  onReviewRequest,
  onJumpToReview,
}: Props) {
  const revision = useRecordsRevision(treeId);
  const t = useT();
  const { locale } = useLocale();
  const scoped = focus && focus.deceased ? focus.id : null;

  // The first render's scope decides whether initialHints still applies:
  // a scope change (a different focus person) must always refetch, but
  // the initial mount for the scope it was rendered with should not.
  const initialScope = useRef(scoped);
  const cacheScope=useQueryScope();
  const load=useCallback(async(signal:AbortSignal)=>{
    const body=await readJson<{ok:boolean;hints?:HintListItem[]}>(`/api/trees/${treeId}/hints${scoped?`?personId=${scoped}`:""}`,signal);
    if(!body.ok)throw new Error("hints_unavailable");
    return body.hints??[];
  },[treeId,scoped]);
  const query=useSessionQuery('record-metadata',{personId:scoped},load,true,initialHints??undefined);
  const [localHints, setLocalHints] = useState<HintListItem[]>(initialHints ?? []);
  const hints=cacheScope?query.data??initialHints??[]:localHints;
  function setHints(next:HintListItem[]|((previous:HintListItem[])=>HintListItem[])){
    if(cacheScope)query.setData(typeof next==='function'?next(query.current().data??initialHints??[]):next);
    else setLocalHints(next);
  }
  const [localLoaded, setLoaded] = useState(initialHints != null);
  const loaded=cacheScope?query.data!==undefined||initialHints!=null:localLoaded;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);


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
    if(cacheScope)return;
    if (revision === 0 && initialHints != null && initialScope.current === scoped) {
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
  }, [treeId, scoped, revision]);

  // A manual re-fetch — currently only DecidedFinds' Restore calls this,
  // once a hint moves back to 'new' and belongs in this list again. No
  // cancellation guard: unlike the mount effect above, nothing here races
  // an unmount or a scope change the way an initial load can.
  function refetch() {
    if(cacheScope){void query.refresh();return;}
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

  async function dismiss(hintId: string) {
    setBusyId(hintId);
    setError(null);
    const result = await decideHint(treeId, hintId, "dismissed");
    setBusyId(null);
    if (result.ok) {
      if(cacheScope)invalidateQueries(cacheScope,'record-metadata');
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

  // The explain route caps one request at HINT_EXPLAIN_MAX_GROUPS
  // people / HINT_EXPLAIN_MAX_IDS hints — batching client-side to the
  // same shape is what stops the overflow being silently sliced off
  // server-side while the response still says ok. At the current sizes
  // an ordinary inbox is a single request.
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
      if (
        currentGroups >= HINT_EXPLAIN_MAX_GROUPS ||
        current.length + ids.length > HINT_EXPLAIN_MAX_IDS
      ) {
        if (current.length > 0) batches.push(current);
        current = [];
        currentGroups = 0;
      }
      current.push(...ids);
      currentGroups += 1;
    }
    if (current.length > 0) batches.push(current);

    // Claimed upfront so a re-render can't queue the same hints twice,
    // but marked PENDING only as each batch actually goes out: marking
    // them all at once shimmered the whole inbox for as long as the
    // slowest request took. A row not yet being fetched just renders
    // without the placeholder.
    for (const id of batches.flat()) explainRequested.current.add(requestKey(id, locale));

    // Two at a time. Strictly sequential meant a reviewer with several
    // people in view waited out every earlier request before the last
    // rows showed anything; unbounded would trip the route's own
    // per-minute limiter and lose the tail.
    const CONCURRENCY = 2;
    let next = 0;
    let failed = false;

    async function worker() {
      while (!failed) {
        const ids = batches[next++];
        if (!ids) return;
        setPendingExplain((prev) => new Set([...prev, ...ids]));
        const ok = await explainBatch(ids);
        setPendingExplain((prev) => {
          const set = new Set(prev);
          for (const id of ids) set.delete(id);
          return set;
        });
        // One failure stops the run rather than hammering a route that
        // just refused us, and the reviewer keeps whatever landed. The
        // batches never sent are un-claimed so a later trigger in this
        // same mount — expanding a weak group, switching language —
        // can still ask for them. (A remount re-asks regardless:
        // explainRequested is a ref and does not outlive it.)
        if (!ok) {
          failed = true;
          for (const id of batches.slice(next).flat()) {
            explainRequested.current.delete(requestKey(id, locale));
          }
          return;
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker)
    );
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
  //
  // showEmptyState overrides that for the review-only overlay, whose
  // whole body is this panel: there, rendering nothing leaves an empty
  // titled box once the reviewed find is gone.
  if (scoped && !loaded) return null;
  if (scoped && visible.length === 0 && !showEmptyState) return null;

  const title = scoped ? t("findsSectionTitle") : t("findsInboxTitle");

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">{title}{loaded && visible.length > 0 ? <span className="ml-2 text-xs font-normal text-neutral-500">{groupSupportingSources(visible).length}</span> : null}</h3>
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
                onReview={onReviewRequest}
                onDismiss={(id) => void dismiss(id)}
                onJumpToReview={onJumpToReview}
                onExplainRequest={onExplainRequest}
              />
            ))}
          </div>
        )}

        {query.error ? <p role="status"><button onClick={()=>void query.refresh()}>{t("retryLoad")}</button></p> : null}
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
          <SupportingSources hints={group.rows} renderSource={(hint) => (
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
          )} />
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
            <SupportingSources hints={group.weakRows} renderSource={(hint) => (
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
            )} />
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
          {hint.facts?.length ? <FactSummary facts={hint.facts} /> : summary.eventplace ? (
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
