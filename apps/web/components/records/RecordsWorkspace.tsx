"use client";

import { useState } from "react";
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

// RecordReviewPanel and EnrichPanel are dynamic: the review queue starts
// empty on every visit (nothing to render until a scan, a search or a
// find review pushes a plan into it), and EnrichPanel only ever mounts
// for a deceased focus person. Loading both eagerly meant every Records
// visit paid for the review machinery (RecordReviewPanel + apply.ts,
// ~50KB) before it could possibly be used — the same lazy pattern
// FamilyTreeViewerV6 already uses for this exact component tree.
const RecordReviewPanel = dynamic(() =>
  import("./RecordReviewPanel").then((m) => ({ default: m.RecordReviewPanel }))
);
const EnrichPanel = dynamic(() =>
  import("./EnrichPanel").then((m) => ({ default: m.EnrichPanel }))
);

// The records page, minus the server's half.
//
// One queue, two doors into it. A scan produces one plan; a search
// produces up to five. They are reviewed one at a time, in the same
// panel, because a family reviewing a marriage certificate and a family
// reviewing an index hit are answering the same question and should not
// have to learn two screens to do it.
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
  }

  function dropActive() {
    const next = queue.filter((_, i) => i !== active);
    setQueue(next);
    setActive(Math.min(active, Math.max(0, next.length - 1)));
  }

  const current = queue[active] ?? null;

  return (
    <div className="space-y-5">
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
        onReview={(plan, hintId) => enqueue([plan], null, hintId)}
      />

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

      {current ? (
        <RecordReviewPanel
          // Remounts on a new plan, so no ticked box survives from the
          // record before it.
          key={current.key}
          treeId={treeId}
          plan={current.plan}
          modeCeiling={modeCeiling}
          initialMode={initialMode}
          scanUrl={current.scanUrl}
          onDone={(summary) => {
            /* The panel stays on its summary; the queue entry goes when
               the reviewer moves on. */
            onApplied?.(summary);
            // A hint-sourced plan that was actually applied is the
            // acceptance — there is no separate confirm step. Nothing
            // applied (everything skipped) leaves the hint 'new', same
            // as if the reviewer had put it aside without opening it.
            if (current.hintId && summary.applied > 0) {
              void decideHint(treeId, current.hintId, "accepted", summary.sourceId);
            }
          }}
        />
      ) : null}

      {current ? (
        <button
          type="button"
          onClick={dropActive}
          className="text-xs text-neutral-500 underline"
        >
          {t("recDismissPlan")}
        </button>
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
