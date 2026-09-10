"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { useRecordsRevision } from "@/components/records/useRecordsRevision";
import { SupportingSources, FactSummary } from "@/components/records/SupportingSources";
import { confidenceBucket, explanationUsableIn } from "@/lib/records/hint-display";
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

type DrawerHint = import("@/lib/records/hint-display").HintListItem;

export function FindsSection({
  treeId,
  personId,
  onReviewHint,
  personVersion,
}: {
  personVersion?: string;
  treeId: string;
  personId: string;
  onReviewHint: (hintId: string, personId: string) => void;
}) {
  const revision = useRecordsRevision(treeId);
  const t = useT();
  const { locale } = useLocale();
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [hints, setHints] = useState<DrawerHint[]>([]);
  // Repairs already attempted, keyed by locale so switching language can
  // still ask once for the language it switched to.
  const repairRequested = useRef<Set<string>>(new Set());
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
  }, [treeId, personId, revision, personVersion]);

  // Repair an explanation stored in the OTHER language, and only that.
  //
  // This section is a free rider by design: it renders whatever the
  // Vondsten page already paid to generate and never commissions work
  // of its own, because a drawer opens every time somebody clicks a
  // person and generating there would put a model call behind ordinary
  // browsing. A wrong-language explanation is the one exception — it is
  // already paid for, it is being rendered right here, and it is
  // unreadable to the person looking at it. The render below hides it
  // either way, so a failed or forbidden repair (a viewer has no rights
  // on the explain route) degrades to a find with no note, never to
  // English prose in a Dutch drawer.
  useEffect(() => {
    if (loadedFor !== personId) return;
    const stale = hints
      .filter((h) => h.explanation !== null)
      .filter((h) => !explanationUsableIn(h.explanation, h.explanationLocale, locale))
      .filter((h) => !repairRequested.current.has(`${locale}:${h.id}`))
      .map((h) => h.id);
    if (stale.length === 0) return;
    for (const id of stale) repairRequested.current.add(`${locale}:${id}`);

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/trees/${treeId}/hints/explain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hintIds: stale.slice(0, 24), locale }),
        });
        const body = (await res.json().catch(() => null)) as
          | { ok?: boolean; explanations?: Record<string, string> }
          | null;
        if (cancelled || !body || body.ok !== true) return;
        const fixed = body.explanations ?? {};
        if (Object.keys(fixed).length === 0) return;
        if (shownPersonRef.current !== personId) return;
        setHints((prev) =>
          prev.map((h) =>
            fixed[h.id] ? { ...h, explanation: fixed[h.id], explanationLocale: locale } : h
          )
        );
      } catch {
        // Silent: a note that fails to arrive is not something the
        // reader asked for, and the row renders fine without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId, personId, loadedFor, hints, locale]);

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
        <SupportingSources hints={hints} renderSource={(h) => {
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
                <FactSummary facts={h.facts ?? []} />
                <p className="mt-1 text-[11px] text-stone-500">{[h.summary.sourcetype, h.summary.archive].filter(Boolean).join(" · ")}</p>
                <a href={h.url} title={h.externalId} target="_blank" rel="noopener noreferrer" className="text-[11px] text-emerald-800 underline">{t("findsViewOriginal")}</a>
                {explanationUsableIn(h.explanation, h.explanationLocale, locale) ? (
                  <p
                    className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-neutral-500"
                    title={h.explanation ?? undefined}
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
        }} />
      </ul>
    </section>
  );
}
