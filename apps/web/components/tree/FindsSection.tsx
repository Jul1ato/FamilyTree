"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { HintSummary } from "@/lib/records/hints";
import { confidenceBucket } from "@/lib/records/hint-display";
import {
  hintConfidenceClasses,
  hintConfidenceLabel,
  hintConfidenceTitle,
} from "@/lib/records/labels";
import { SectionHeader } from "./PersonDrawer";

// One person's Vondsten finds, in the drawer. Only ever mounted for
// somebody recorded as deceased (the parent's job — this component
// trusts it), and only ever shows 'new' hints: once a reviewer decides
// one, it belongs in the change history, not here.
//
// Same lazy-per-person fetch shape as MedicalSection, at a fraction of
// the size — there is nothing to edit here, only something to open.

interface DrawerHint {
  id: string;
  score: number;
  summary: HintSummary;
  explanation: string | null;
}

export function FindsSection({
  treeId,
  personId,
  onReviewHint,
}: {
  treeId: string;
  personId: string;
  onReviewHint: (hintId: string, personId: string) => void;
}) {
  const t = useT();
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [hints, setHints] = useState<DrawerHint[]>([]);
  // Guards against a slow fetch resolving after the drawer has already
  // moved to a different person — same pattern MedicalSection uses.
  const shownPersonRef = useRef(personId);

  useEffect(() => {
    let cancelled = false;
    shownPersonRef.current = personId;
    (async () => {
      try {
        const res = await fetch(`/api/trees/${treeId}/hints?personId=${personId}`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          setHints([]);
          setLoadedFor(personId);
          return;
        }
        const body = (await res.json()) as { ok?: boolean; hints?: DrawerHint[] };
        if (cancelled || shownPersonRef.current !== personId) return;
        setHints(body.ok ? (body.hints ?? []) : []);
        setLoadedFor(personId);
      } catch {
        if (!cancelled) {
          setHints([]);
          setLoadedFor(personId);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId, personId]);

  // Invisible until this person's own hints are in — never flashes an
  // empty section — and invisible again once they load empty, exactly
  // like MedicalSection's read-mode behaviour: most people have nothing
  // to show here, and a header over "nothing found" would be a standing
  // line in almost every drawer.
  if (loadedFor !== personId || hints.length === 0) return null;

  return (
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader>{t("findsSectionTitle")}</SectionHeader>
      <ul className="space-y-1.5">
        {hints.map((h) => {
          const bucket = confidenceBucket(h.score);
          return (
            <li
              key={h.id}
              className="flex items-start justify-between gap-2 rounded-md border border-neutral-200 px-2 py-1.5"
            >
              <div className="min-w-0">
                <p className="flex min-w-0 items-center gap-1.5 text-xs text-neutral-800">
                  <span className="min-w-0 truncate">
                    {[h.summary.eventtype, h.summary.eventplace].filter(Boolean).join(" — ")}
                  </span>
                  <span
                    title={hintConfidenceTitle(bucket, t)}
                    className={`shrink-0 rounded px-1 py-0.5 text-[10px] ${hintConfidenceClasses(bucket)}`}
                  >
                    {hintConfidenceLabel(bucket, t)}
                  </span>
                </p>
                {h.explanation ? (
                  <p
                    className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-neutral-500"
                    title={h.explanation}
                  >
                    {h.explanation}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => onReviewHint(h.id, personId)}
                className="shrink-0 rounded-md bg-neutral-900 px-2 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
              >
                {t("findsReview")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
