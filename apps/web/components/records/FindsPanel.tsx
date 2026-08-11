"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { HintSummary } from "@/lib/records/hints";
import type { ReviewPlan } from "@/lib/records/plan";
import { decideHint } from "@/app/t/[treeId]/records/actions";
import { errorText } from "./RecordScanUploader";

// The inbox door: what Vondsten's nightly scan already found, waiting on
// a human. Focus-scoped when a deceased person is on screen (their finds
// first), tree-wide by score otherwise — the same "focus narrows, never
// widens" shape EnrichPanel already has, just for a list instead of a
// search button.
//
// Review hydrates the hint into a ReviewPlan through the resolve route
// (no AI) and hands it to the workspace's own queue — from there it is
// reviewed exactly like a scan or a search hit, because that is what it
// now is. Dismiss never opens the queue at all; it is the quick "not
// this one" a reviewer can do without leaving the list.

export interface HintListItem {
  id: string;
  personId: string;
  personName: string;
  score: number;
  summary: HintSummary;
  url: string;
  foundAt: string;
}

interface Props {
  treeId: string;
  /** Deceased persons only get a scoped list; anyone else falls back to
   *  the tree-wide inbox — the same gate EnrichPanel uses. */
  focus: { id: string; name: string; deceased: boolean } | null;
  /** Opened from a specific badge — resolves straight into the queue. */
  initialHintId?: string | null;
  onReview: (plan: ReviewPlan, hintId: string) => void;
}

export function FindsPanel({ treeId, focus, initialHintId, onReview }: Props) {
  const t = useT();
  const [hints, setHints] = useState<HintListItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoResolved = useRef<string | null>(null);

  const scoped = focus && focus.deceased ? focus.id : null;

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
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

  if (!loaded) return null;
  if (hints.length === 0) return null;

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">
        {scoped ? t("findsSectionTitle") : t("findsInboxTitle")}
      </h3>
      <p className="mt-1 text-xs text-neutral-500">{t("findsInboxIntro")}</p>

      <ul className="mt-3 space-y-2">
        {hints.map((hint) => (
          <li
            key={hint.id}
            className="rounded-md border border-neutral-200 px-3 py-2 text-[13px]"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-neutral-900">
                  {scoped ? hint.summary.matched_name : hint.personName}
                </p>
                <p className="text-xs text-neutral-500">
                  {[hint.summary.eventtype, hint.summary.eventplace]
                    .filter(Boolean)
                    .join(" — ")}
                  {hint.summary.birth_year ? `, ${hint.summary.birth_year}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void review(hint.id)}
                  disabled={busyId === hint.id}
                  className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t("findsReview")}
                </button>
                <button
                  type="button"
                  onClick={() => void dismiss(hint.id)}
                  disabled={busyId === hint.id}
                  className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t("findsDismiss")}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {error ? (
        <p role="status" className="mt-3 text-[13px] text-red-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}
