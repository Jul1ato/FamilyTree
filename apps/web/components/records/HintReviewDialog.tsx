"use client";

import { useEffect, useState, useId } from "react";
import dynamic from "next/dynamic";
import {useQueryScope} from "@/lib/query/provider";
import { useT } from "@/lib/i18n/context";
import type { ApplyMode } from "@/lib/records/ai-settings";
import type { ReviewPlan } from "@/lib/records/plan";
import type { ApplySummary } from "@/lib/records/apply";
import { ReviewDialog } from "./ReviewDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { errorText } from "@/lib/records/error-text";

const Panel = dynamic(() => import("./RecordReviewPanel").then(m => m.RecordReviewPanel), {
  loading: () => <Skeleton className="h-64" />,
});
const permanent = new Set(["hint_decided", "not_found", "living_person", "bad_request", "forbidden", "unauthorized", "record_invalid"]);
type Resolution = { ok?: boolean; plan?: ReviewPlan; error?: string; url?: string };
// Share only pending requests, never a cached permission decision or stale plan.
const pending = new Map<string, Promise<Resolution>>();
function resolve(treeId: string, hintId: string,sessionScope:string) {
  const key = `${sessionScope}:${treeId}:${hintId}`;
  let request = pending.get(key);
  if (!request) {
    request = fetch(`/api/trees/${treeId}/hints/${hintId}/resolve`, {
      method: "POST", signal: AbortSignal.timeout(25_000),
    }).then(async res => {
      const body = await res.json();
      return { ...body, ok: res.ok && body.ok } as Resolution;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

/** Both the records inbox and the tree mount this shell directly on click. */
export function HintReviewDialog({ treeId, hintId, modeCeiling, initialMode, onClose, onApplied }: {
  treeId: string; hintId: string; modeCeiling: ApplyMode; initialMode?: ApplyMode;
  onClose: () => void; onApplied?: (summary: ApplySummary) => void;
}) {
  const t = useT();
  const scope=useQueryScope(),instance=useId();
  const sessionScope=scope?`${scope.userId}:${scope.accessScope}`:instance;
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${treeId}:${hintId}:${attempt}`;
  const [result, setResult] = useState<{ key: string; body: Resolution } | null>(null);
  useEffect(() => {
    let active = true;
    void resolve(treeId, hintId,sessionScope).then(body => {
      if (active) setResult({ key: requestKey, body });
    }).catch(() => {
      if (active) setResult({ key: requestKey, body: { error: "provider_unavailable" } });
    });
    return () => { active = false; };
  }, [treeId, hintId, requestKey,sessionScope]);
  const body = result?.key === requestKey ? result.body : null;
  return <ReviewDialog title={t("recReviewDialogTitle")} onClose={() => {
    window.dispatchEvent(new CustomEvent("records-changed", { detail: { treeId } }));
    onClose();
  }}>
    {!body ? <div role="status" aria-live="polite"><p>{t("recResolveLoading")}</p><Skeleton className="mt-4 h-64" /></div>
      : body.ok && body.plan ? <Panel key={hintId} treeId={treeId} plan={body.plan}
          modeCeiling={modeCeiling} initialMode={initialMode} hintId={hintId} fromHint
          onDone={summary => {
            onApplied?.(summary);
              if(summary.treeChanged)window.dispatchEvent(new CustomEvent('tree-server-changed',{detail:{treeId}}));
            if (summary.failed === 0) window.dispatchEvent(new CustomEvent("records-changed", { detail: { treeId } }));
          }} />
      : <div className="space-y-4">
          <p role="alert">{errorText(t, body.error, 0)}</p>
          {body.url && <a href={body.url} target="_blank" rel="noopener noreferrer" className="block underline">{t("findsViewOriginal")}</a>}
          {!permanent.has(body.error ?? "") && <button className="rounded bg-neutral-900 px-3 py-2 text-white" onClick={() => setAttempt(n => n + 1)}>{t("recResolveRetry")}</button>}
        </div>}
  </ReviewDialog>;
}
