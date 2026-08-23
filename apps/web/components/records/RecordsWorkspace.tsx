"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useT } from "@/lib/i18n/context";
import type { ApplyMode, ProviderId } from "@/lib/records/ai-settings";
import type { ReviewPlan } from "@/lib/records/plan";
import type { ApplySummary } from "@/lib/records/apply";
import type { HintListItem } from "@/lib/records/hint-display";
import { decideHint } from "@/app/t/[treeId]/records/actions";
import { RecordScanUploader } from "./RecordScanUploader";
import { FindsPanel } from "./FindsPanel";
import { ReviewDialog } from "./ReviewDialog";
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
  () => import("./RecordReviewPanel").then((m) => ({ default: m.RecordReviewPanel })),
  {
    loading: () => (
      <div className="space-y-4">
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    ),
  }
);
const EnrichPanel = dynamic(
  () => import("./EnrichPanel").then((m) => ({ default: m.EnrichPanel })),
  { loading: () => <Skeleton className="h-32" /> }
);

// The records page, minus the server's half.
//
// One queue, two doors into it. A scan produces one plan; a search
// produces up to five. They are reviewed one at a time, in a dialog over
// the rest of the page, because a family reviewing a marriage
// certificate and a family reviewing an index hit are answering the
// same question and should not have to learn two screens to do it.
//
// Closing the dialog does NOT drop the queue — a plan stays queued
// ("In review" on its FindsPanel row) until it is applied or explicitly
// put aside, and a "Resume review" bar keeps that state visible on the
// page rather than invisible behind a closed dialog. That is the whole
// lesson of round 2: state a reviewer can't see reads as state that
// doesn't exist.
//
// Applied plans leave the queue rather than staying as ticked-off
// history: the tree itself is the record of what happened, and the
// change feed is where it is read.

interface Props {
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
  /** Set when hosted inside RecordsOverlay: hides the standalone page's
   *  back-to-person link, which would otherwise navigate away from a
   *  dialog that is already sitting on top of the tree. */
  embedded?: boolean;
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
  modeCeiling,
  availableProviders,
  aiConfigured,
  focus,
  initialMode,
  initialHintId,
  initialHints,
  embedded = false,
  onApplied,
}: Props) {
  const t = useT();
  const [queue, setQueue] = useState<QueuedPlan[]>([]);
  const [active, setActive] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  // Which hints an accept has actually landed for — set only once
  // decideHint resolves ok, never optimistically. FindsPanel reads this
  // to drop a row from the inbox; nothing applied, or a decideHint
  // failure, leaves a hint's id out of this set and its row visible,
  // which is the truth.
  const [acceptedHintIds, setAcceptedHintIds] = useState<Set<string>>(new Set());

  // Derived, not stored: a hint is "in review" exactly when some queue
  // entry still points at it, so this can never drift from the queue
  // the way a second piece of state could.
  const inReviewHintIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of queue) if (entry.hintId) ids.add(entry.hintId);
    return ids;
  }, [queue]);

  const current = queue[active] ?? null;

  if (!aiConfigured) {
    return (
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
        {t("aiNotConfigured")}
      </p>
    );
  }

  // Both of these compute from the rendered value and set state once.
  // Deriving inside a setQueue updater would look tidier and would run
  // twice under StrictMode, which for a counter like `nextKey` means two
  // different keys for the same plan.
  function enqueue(plans: ReviewPlan[], scanUrl: string | null, hintId?: string) {
    if (plans.length === 0) return;
    const added = plans.map((plan) => ({ plan, scanUrl, key: nextKey++, hintId }));
    setQueue([...queue, ...added]);
    setActive(queue.length);
    setReviewOpen(true);
  }

  function dropActive() {
    const next = queue.filter((_, i) => i !== active);
    setQueue(next);
    setActive(Math.min(active, Math.max(0, next.length - 1)));
    if (next.length === 0) setReviewOpen(false);
  }

  // FindsPanel's "Go to review" button on an already-queued hint, and
  // the resume bar below for the whole queue.
  function jumpToReview(hintId: string) {
    const idx = queue.findIndex((entry) => entry.hintId === hintId);
    if (idx === -1) return;
    setActive(idx);
    setReviewOpen(true);
  }

  return (
    <div className="space-y-5">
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

      <RecordScanUploader
        treeId={treeId}
        hintPersonId={focus?.id ?? null}
        onExtracted={(plan, scanUrl) => enqueue([plan], scanUrl)}
      />

      {focus && focus.deceased && availableProviders.length > 0 ? (
        <EnrichPanel
          treeId={treeId}
          personId={focus.id}
          personName={focus.name}
          availableProviders={availableProviders}
          onPlans={(plans) => enqueue(plans, null)}
        />
      ) : null}

      {focus && !focus.deceased ? (
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-[13px] text-neutral-600">
          {t("recLivingPerson")}
        </p>
      ) : null}

      <FindsPanel
        treeId={treeId}
        focus={focus}
        initialHintId={initialHintId}
        initialHints={initialHints}
        inReviewHintIds={inReviewHintIds}
        acceptedHintIds={acceptedHintIds}
        onReview={(plan, hintId) => enqueue([plan], null, hintId)}
        onJumpToReview={jumpToReview}
      />

      {current && reviewOpen ? (
        <ReviewDialog title={t("recReviewDialogTitle")} onClose={() => setReviewOpen(false)}>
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
            onDone={(summary) => {
              /* The panel stays on its summary; the queue entry goes when
                 the reviewer moves on. */
              onApplied?.(summary);
              // A hint-sourced plan that was actually applied is the
              // acceptance — there is no separate confirm step. Nothing
              // applied (everything skipped) leaves the hint 'new', same
              // as if the reviewer had put it aside without opening it.
              // Only recorded as accepted once decideHint actually
              // resolves ok — never optimistically, so a failure here
              // leaves the row visible and in-review rather than quietly
              // dropping it while the hint is still 'new' in the database.
              const hintId = current.hintId;
              if (hintId && summary.applied > 0) {
                void decideHint(treeId, hintId, "accepted", summary.sourceId).then(
                  (result) => {
                    if (result.ok) {
                      setAcceptedHintIds((prev) => new Set(prev).add(hintId));
                    }
                  }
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
        </ReviewDialog>
      ) : null}

      {focus && !embedded ? (
        <Link
          href={`/t/${treeId}/tree-v6/${focus.id}`}
          className="block text-xs text-neutral-500 underline"
        >
          {t("recBackToPerson", { name: focus.name })} <span aria-hidden>→</span>
        </Link>
      ) : null}
    </div>
  );
}
