"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResearchView } from "@/lib/records/research/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useT } from "@/lib/i18n/context";
import type { ResearchBootstrap } from "@/lib/records/research/index";
import type { ApplyMode, ProviderId } from "@/lib/records/ai-settings";
import type { ReviewPlan } from "@/lib/records/plan";
import type { ApplySummary } from "@/lib/records/apply";
import type { HintListItem } from "@/lib/records/hint-display";
import { RecordScanUploader } from "./RecordScanUploader";
import { FindsPanel } from "./FindsPanel";
import { ReviewDialog } from "./ReviewDialog";
import { HintReviewDialog } from "./HintReviewDialog";
import { ResearchWorkspace } from "./ResearchWorkspace";
import { Skeleton } from "@/components/ui/Skeleton";

// RecordReviewPanel and EnrichPanel are dynamic: the review queue starts
// empty on every visit (nothing to render until a scan, a search or a
// find review pushes a plan into it), and EnrichPanel only ever mounts
// for a deceased focus person. Loading both eagerly meant every Records
// visit paid for the review machinery (RecordReviewPanel + apply.ts,
// ~50KB) before it could possibly be used — the same lazy pattern
// FamilyTreeViewerV6 already uses for this exact component tree.
//
// Both carry a `loading` fallback: without one, a reviewer's first
// click on Review rendered nothing at all while the chunk fetched — the
// literal cause of "it just disappears, I don't know what happened".
// RecordReviewPanel's fallback now renders INSIDE the review dialog, so
// the first open is never an empty shell either.
const RecordReviewPanel = dynamic(
  () =>
    import("./RecordReviewPanel").then((m) => ({
      default: m.RecordReviewPanel,
    })),
  {
    loading: () => (
      <div className="space-y-4">
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    ),
  },
);
const EnrichPanel = dynamic(
  () => import("./EnrichPanel").then((m) => ({ default: m.EnrichPanel })),
  { loading: () => <Skeleton className="h-32" /> },
);

// Scans and searches keep a local review queue. Archive hints use the
// same direct review dialog as the tree, independently of research readiness.

interface Props {
  view?: ResearchView;
  treeId: string;
  modeCeiling: ApplyMode;
  availableProviders: ProviderId[];
  aiConfigured: boolean;
  /** Present when the reviewer arrived from somebody's drawer. */
  focus: { id: string; name: string; deceased: boolean } | null;
  /** Seeds the review panel's own mode switcher — the chat popup's session mode. */
  initialMode?: ApplyMode;
  /** Opened on a specific Vondsten find — auto-resolves it into the queue. */
  initialHintId?: string | null;
  /** Server-rendered first page of finds, so FindsPanel has something to
   *  show at first paint instead of a blank card until its own fetch
   *  lands. Null means the server read failed; FindsPanel falls back to
   *  fetching client-side exactly as it always has. */
  initialHints?: HintListItem[] | null;
  /** Server-loaded research state prevents replacing the initial layout after hydration. */
  initialResearch?: ResearchBootstrap;
  /** Set when hosted inside RecordsOverlay: hides the standalone page's
   *  back-to-person link, which would otherwise navigate away from a
   *  dialog that is already sitting on top of the tree. */
  embedded?: boolean;
  /** Opened to review ONE find (a Review button in somebody's drawer)
   *  rather than to work on records generally. Hides the scan and
   *  archive-search cards: they are a different errand, and answering a
   *  "review this find" click with two unrelated forms — while the
   *  finds list is still loading and blank — is what made this look
   *  like the wrong screen. */
  reviewOnly?: boolean;
  /** Fires with every apply summary, so the overlay knows whether to
   *  refresh the canvas underneath it when it closes. */
  onApplied?: (summary: ApplySummary) => void;
}

interface QueuedPlan {
  plan: ReviewPlan;
  scanUrl: string | null;
  key: number;
  /** Set when this plan came from a Vondsten find — applying it decides
   *  the hint 'accepted'; there is no separate confirmation step. */
  hintId?: string;
}

let nextKey = 1;

export function RecordsWorkspace({
  treeId,
  view,
  modeCeiling,
  availableProviders,
  aiConfigured,
  focus,
  initialMode,
  initialHintId,
  initialHints,
  initialResearch,
  embedded = false,
  reviewOnly = false,
  onApplied,
}: Props) {
  const t = useT();
  const [researchReady, setResearchReady] = useState(
    initialResearch?.enabled ?? false,
  );
  const researchReadiness = useCallback((ready: boolean) => {
    setResearchReady(ready);
  }, []);
  const [reviewHintId, setReviewHintId] = useState<string | null>(initialHintId ?? null);
  const [queue, setQueue] = useState<QueuedPlan[]>([]);
  const [active, setActive] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  // Which hints an accept has actually landed for — set only once
  // decideHint resolves ok, never optimistically. FindsPanel reads this
  // to drop a row from the inbox; nothing applied, or a decideHint
  // failure, leaves a hint's id out of this set and its row visible,
  // which is the truth.
  const [acceptedHintIds, setAcceptedHintIds] = useState<Set<string>>(
    new Set(),
  );

  // Derived, not stored: a hint is "in review" exactly when some queue
  // entry still points at it, so this can never drift from the queue
  // the way a second piece of state could.
  const inReviewHintIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of queue) if (entry.hintId) ids.add(entry.hintId);
    return ids;
  }, [queue]);

  const current = queue[active] ?? null;

  // Arriving on a specific find (a drawer's Review button, a ?hintId=
  // link): resolve it straight away. This used to wait for FindsPanel's
  // own list fetch to land and for the hint to be found in it — two
  // requests in series before anything appeared. The list-presence
  // check it also did is now the resolve route's own status guard,
  // which answers 409 for a find someone else already handled.
  const autoResolved = useRef<string | null>(null);
  useEffect(() => {
    if (!initialHintId) return;
    if (autoResolved.current === initialHintId) return;
    autoResolved.current = initialHintId;
    void beginReview(initialHintId);
  }, [initialHintId]);

  // `added` is built OUTSIDE the updater on purpose: deriving it inside
  // would run twice under StrictMode, and for a counter like `nextKey`
  // that means two different keys for the same plan. The updater itself
  // has to read `prev` rather than the rendered `queue`, because this
  // is now called from an async continuation seconds after the render
  // that captured it — spreading the stale value would drop anything
  // queued in between (a scan finished while a find was resolving).
  function enqueue(
    plans: ReviewPlan[],
    scanUrl: string | null,
    hintId?: string,
    open = true,
  ) {
    if (plans.length === 0) return;
    const added = plans.map((plan) => ({
      plan,
      scanUrl,
      key: nextKey++,
      hintId,
    }));
    setQueue((prev) => {
      setActive(prev.length);
      return [...prev, ...added];
    });
    if (open) setReviewOpen(true);
  }

  function closeReview() {
    setReviewOpen(false);
  }

  function dropActive() {
    const next = queue.filter((_, i) => i !== active);
    setQueue(next);
    setActive(Math.min(active, Math.max(0, next.length - 1)));
    if (next.length === 0) closeReview();
  }

  // FindsPanel's "Go to review" button on an already-queued hint, and
  // the resume bar below for the whole queue.
  function jumpToReview(hintId: string) {
    const idx = queue.findIndex((entry) => entry.hintId === hintId);
    if (idx === -1) return;
    setActive(idx);
    setReviewOpen(true);
  }

  // Direct hint review does not depend on research initialization.
  function beginReview(hintId: string) {
    setReviewHintId(hintId);
  }

  return (
    <div className="space-y-5">
      {!reviewOnly && <div hidden={view === "records"}><ResearchWorkspace
        treeId={treeId}
        visible={view !== "records"}
        focus={focus}
        section={view === "records" ? undefined : view}
        initialResearch={initialResearch}
        onReady={researchReadiness}
        onApplied={(summary) => {
          onApplied?.(summary);
          if (summary.hintId && summary.failed === 0) setAcceptedHintIds(prev => new Set(prev).add(summary.hintId!));
        }}
      /></div>}
      {!aiConfigured && (
        <p className="text-sm text-neutral-600">{t("aiNotConfigured")}</p>
      )}
      {queue.length > 0 && !reviewOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
          <span>
            {queue.length === 1
              ? t("recReviewResumeOne")
              : t("recReviewResumeMany", { count: queue.length })}
          </span>
          <button
            type="button"
            onClick={() => setReviewOpen(true)}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            {t("recReviewResume")}
          </button>
        </div>
      ) : null}

      {aiConfigured && !reviewOnly && (!researchReady || view === "records") && (!view || view === "records") ? (
        <RecordScanUploader
          treeId={treeId}
          hintPersonId={focus?.id ?? null}
          onExtracted={(plan, scanUrl) => enqueue([plan], scanUrl)}
        />
      ) : null}

      {aiConfigured &&
      !reviewOnly &&
      (!researchReady || view === "records") &&
      (!view || view === "records") &&
      focus &&
      focus.deceased &&
      availableProviders.length > 0 ? (
        <EnrichPanel
          treeId={treeId}
          personId={focus.id}
          personName={focus.name}
          availableProviders={availableProviders}
          onPlans={(plans) => enqueue(plans, null)}
        />
      ) : null}

      {!reviewOnly && focus && !focus.deceased ? (
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-[13px] text-neutral-600">
          {t("recLivingPerson")}
        </p>
      ) : null}

      {(!view || view === "records") && <FindsPanel key={`${treeId}:${focus?.deceased?focus.id:"all"}`}
        treeId={treeId}
        focus={focus}
        showEmptyState={reviewOnly || view === "records"}
        initialHints={initialHints}
        inReviewHintIds={inReviewHintIds}
        acceptedHintIds={acceptedHintIds}
        onReviewRequest={(hintId) => void beginReview(hintId)}
        onJumpToReview={jumpToReview}
      />}

      {reviewHintId && <HintReviewDialog treeId={treeId} hintId={reviewHintId}
        modeCeiling={modeCeiling} initialMode={initialMode} onClose={() => setReviewHintId(null)}
        onApplied={summary => {
          onApplied?.(summary);
          if (summary.hintId && summary.failed === 0) setAcceptedHintIds(prev => new Set(prev).add(summary.hintId!));
        }} />}
      {reviewOpen && current ? (
        <ReviewDialog title={t("recReviewDialogTitle")} onClose={closeReview}>
            <>
              {queue.length > 1 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs uppercase tracking-wide text-neutral-500">
                    {t("recQueue")}
                  </span>
                  {queue.map((entry, i) => (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => setActive(i)}
                      className={[
                        "rounded-md border px-2.5 py-1 text-xs",
                        i === active
                          ? "border-neutral-900 bg-neutral-900 text-white"
                          : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50",
                      ].join(" ")}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
              ) : null}

              <RecordReviewPanel
                // Remounts on a new plan, so no ticked box survives from the
                // record before it.
                key={current.key}
                treeId={treeId}
                plan={current.plan}
                modeCeiling={modeCeiling}
                initialMode={initialMode}
                scanUrl={current.scanUrl}
                fromHint={!!current.hintId}
                hintId={current.hintId}
                onDone={(summary) => {
                  /* The panel stays on its summary; the queue entry goes when
                 the reviewer moves on. */
                  onApplied?.(summary);
                  if (summary.hintId && summary.applied > 0) {
                    setAcceptedHintIds((prev) =>
                      new Set(prev).add(summary.hintId!),
                    );
                  }
                }}
              />

              <button
                type="button"
                onClick={dropActive}
                className="text-xs text-neutral-500 underline"
              >
                {t("recDismissPlan")}
              </button>
            </>
        </ReviewDialog>
      ) : null}

      {focus && !embedded ? (
        <Link
          href={`/t/${treeId}/tree-v6/${focus.id}`}
          className="block text-xs text-neutral-500 underline"
        >
          {t("recBackToPerson", { name: focus.name })}{" "}
          <span aria-hidden>→</span>
        </Link>
      ) : null}
    </div>
  );
}
