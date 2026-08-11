"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { ApplyMode } from "@/lib/records/ai-settings";
import type { ReviewPlan } from "@/lib/records/plan";
import { RecordReviewPanel } from "@/components/records/RecordReviewPanel";
import { errorText } from "@/components/records/RecordScanUploader";
import type { WizardPersonSnapshot } from "./wizard-types";

type CardStatus =
  | { kind: "pending" }
  | { kind: "searching" }
  | { kind: "found"; plans: ReviewPlan[]; reviewedCount: number }
  | { kind: "empty" }
  | { kind: "retry"; message: string };

interface EnrichResponse {
  ok?: boolean;
  error?: string;
  refusal?: boolean;
  plans?: ReviewPlan[];
}

/**
 * "We found records about your grandmother" — the discovery moment.
 * Zero new backend surface: this sequentially drives the same
 * /api/trees/{id}/ai/records/enrich route and RecordReviewPanel the
 * records page already uses, just automatically and for several people
 * in a row instead of one button click on one person.
 *
 * Sequential on purpose: aiEnrichRateLimit is 3/min per user, and each
 * search already takes tens of seconds — firing them in parallel would
 * self-inflict 429s for no speed gain.
 */
export function DiscoveryStep({
  treeId,
  people,
  modeCeiling,
  onContinue,
}: {
  treeId: string;
  people: WizardPersonSnapshot[];
  modeCeiling: ApplyMode;
  onContinue: () => void;
}) {
  const t = useT();
  const [status, setStatus] = useState<Record<string, CardStatus>>(() =>
    Object.fromEntries(people.map((p) => [p.id, { kind: "pending" as const }]))
  );
  const [reviewing, setReviewing] = useState<{ personId: string; planIndex: number } | null>(null);
  const started = useRef(false);

  async function search(personId: string) {
    setStatus((prev) => ({ ...prev, [personId]: { kind: "searching" } }));
    try {
      const res = await fetch(`/api/trees/${treeId}/ai/records/enrich`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId }),
      });
      const body = (await res.json().catch(() => null)) as EnrichResponse | null;

      if (!body || body.ok !== true) {
        setStatus((prev) => ({
          ...prev,
          [personId]: { kind: "retry", message: errorText(t, body?.error, res.status) },
        }));
        return;
      }
      const plans = body.plans ?? [];
      setStatus((prev) => ({
        ...prev,
        [personId]:
          plans.length > 0 ? { kind: "found", plans, reviewedCount: 0 } : { kind: "empty" },
      }));
    } catch {
      setStatus((prev) => ({
        ...prev,
        [personId]: { kind: "retry", message: t("recExtractFailed") },
      }));
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      for (const person of people) {
        await search(person.id);
      }
    })();
    // Runs once for the person list this step mounted with — a search
    // that comes back after a person is added mid-step would be racing
    // a list that no longer matches what's on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-neutral-900">{t("wizardDiscoveryTitle")}</h2>
        <p className="mt-1 text-sm text-neutral-600">{t("wizardDiscoveryHelp")}</p>
        <p className="mt-1 text-xs text-neutral-500">{t("wizardDiscoveryLivingNote")}</p>
      </div>

      <div className="space-y-3">
        {people.map((person) => {
          const name = [person.firstName, person.surname].filter(Boolean).join(" ");
          const s = status[person.id] ?? { kind: "pending" as const };
          const isReviewingThis = reviewing?.personId === person.id;
          const activePlan =
            isReviewingThis && s.kind === "found" ? s.plans[reviewing!.planIndex] : null;

          return (
            <div key={person.id} className="rounded border border-neutral-200 bg-white p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-neutral-900">{name}</span>
                {s.kind === "searching" ? (
                  <span className="text-xs italic text-neutral-500">
                    {t("wizardDiscoverySearching", { name })}
                  </span>
                ) : null}
              </div>

              {s.kind === "found" ? (
                <div className="mt-2 flex items-center justify-between gap-3">
                  <p className="text-xs text-neutral-600">
                    {t("wizardDiscoveryFound", { count: s.plans.length, name })}
                  </p>
                  {!isReviewingThis ? (
                    <button
                      type="button"
                      onClick={() => setReviewing({ personId: person.id, planIndex: 0 })}
                      className="shrink-0 text-xs font-medium text-neutral-900 underline"
                    >
                      {t("wizardDiscoveryReview")}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {s.kind === "empty" ? (
                <p className="mt-2 text-xs text-neutral-500">
                  {t("wizardDiscoveryNothing", { name })}
                </p>
              ) : null}

              {s.kind === "retry" ? (
                <div className="mt-2 flex items-center gap-3">
                  <p className="text-xs text-red-700">{s.message}</p>
                  <button
                    type="button"
                    onClick={() => void search(person.id)}
                    className="shrink-0 text-xs font-medium text-neutral-900 underline"
                  >
                    {t("wizardDiscoveryRetry")}
                  </button>
                </div>
              ) : null}

              {activePlan ? (
                <div className="mt-3 border-t border-neutral-100 pt-3">
                  <RecordReviewPanel
                    key={reviewing!.planIndex}
                    treeId={treeId}
                    plan={activePlan}
                    modeCeiling={modeCeiling}
                    onDone={() => {
                      setStatus((prev) => {
                        const current = prev[person.id];
                        if (current?.kind !== "found") return prev;
                        return {
                          ...prev,
                          [person.id]: { ...current, reviewedCount: current.reviewedCount + 1 },
                        };
                      });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setReviewing(null)}
                    className="mt-2 text-xs text-neutral-500 underline"
                  >
                    {t("wizardDoLater")}
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div>
        <button
          type="button"
          onClick={onContinue}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {t("wizardContinue")}
        </button>
        <p className="mt-2 text-xs text-neutral-500">{t("wizardDiscoveryLater")}</p>
      </div>
    </div>
  );
}
