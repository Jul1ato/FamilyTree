"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { buildIndexes } from "@/lib/tree/indexes";
import { collectAncestors, type AncestorLine } from "@/lib/tree/health";
import { loadTreePayload, saveTreePayload, deleteTreePayload } from "@/lib/tree/cache";
import { formatDateEuropean, yearOf } from "@/lib/date";
import { PersonPicker } from "@/components/tree/PersonPicker";
import { Spinner } from "@/components/ui/Spinner";
import { useT } from "@/lib/i18n/context";

// Ancestor health report: pick a person, see every recorded medical
// condition among their direct ancestors, grouped by category with
// generation and maternal/paternal line. Client-rendered because both
// inputs are already client-side: the tree payload lives in IndexedDB
// (same cache the viewer uses) and the conditions come from one
// tree-wide fetch.

interface TreeMedicalCondition {
  id: string;
  personId: string;
  category: string;
  conditionName: string;
  onsetAge: number | null;
  onsetDate: string | null;
  notes: string | null;
}

// Display order — most hereditary-relevant first, "other" last. Must
// cover every medical_category enum value or the bucket won't render.
const CATEGORY_ORDER = [
  "cardiovascular",
  "cancer",
  "metabolic",
  "neurological",
  "mental_health",
  "autoimmune",
  "respiratory",
  "genetic",
  "other",
] as const;

function categoryLabel(k: string, t: ReturnType<typeof useT>): string {
  switch (k) {
    case "cardiovascular": return t("medCatCardiovascular");
    case "cancer": return t("medCatCancer");
    case "metabolic": return t("medCatMetabolic");
    case "neurological": return t("medCatNeurological");
    case "mental_health": return t("medCatMentalHealth");
    case "autoimmune": return t("medCatAutoimmune");
    case "respiratory": return t("medCatRespiratory");
    case "genetic": return t("medCatGenetic");
    default: return t("medCatOther");
  }
}

function generationLabel(depth: number, t: ReturnType<typeof useT>): string {
  if (depth === 0) return t("generationSelf");
  if (depth === 1) return t("generationParents");
  if (depth === 2) return t("generationGrandparents");
  return t("generationN", { n: depth });
}

function lineLabel(lines: Set<AncestorLine>, t: ReturnType<typeof useT>): string | null {
  const maternal = lines.has("maternal");
  const paternal = lines.has("paternal");
  if (maternal && paternal) return t("lineBoth");
  if (maternal) return t("lineMaternal");
  if (paternal) return t("linePaternal");
  if (lines.has("unknown")) return t("lineUnknownSide");
  return null; // focal person — no line
}

function lifespan(p: TreePerson): string {
  const b = yearOf(p.birth);
  const d = yearOf(p.death);
  if (!b && !d) return "";
  return `(${b ?? "?"}–${d ?? ""})`;
}

export function HealthReport({
  treeId,
  personId,
}: {
  treeId: string;
  personId: string;
}) {
  const t = useT();
  const router = useRouter();

  const [payload, setPayload] = useState<TreePayload | null>(null);
  const [conditions, setConditions] = useState<TreeMedicalCondition[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Simplified copy of FamilyTreeViewer's cache→revalidate machine:
  // paint from IndexedDB when warm, always revalidate with ?since=,
  // swap in fresh data on a version change. No showHidden here — the
  // report always uses the regular member view.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = await loadTreePayload(treeId);
      if (cancelled) return;
      let sinceVersion = "";
      if (cached) {
        setPayload(cached.payload);
        sinceVersion = cached.version;
        if(cached.version&&Date.now()-cached.savedAt<30000)return;
      }
      try {
        const res = await fetch(
          `/api/trees/${treeId}/payload?since=${encodeURIComponent(sinceVersion)}`,
          { cache: "no-store" }
        );
        if (cancelled) return;
        if (res.status === 204) { if(cached)void saveTreePayload(treeId,cached.payload,cached.version); return; }
        if (!res.ok) {
          if(res.status===401||res.status===403){setPayload(null);void deleteTreePayload(treeId);window.dispatchEvent(new CustomEvent('familytree-access-denied',{detail:{treeId}}));}
          if (!cached) setLoadError(true);
          return;
        }
        const body = (await res.json()) as { payload: TreePayload; version: string };
        if (cancelled) return;
        setPayload(body.payload);
        saveTreePayload(treeId, body.payload, body.version);
      } catch {
        if (!cached) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/trees/${treeId}/medical`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(true);
          return;
        }
        const body = (await res.json()) as { conditions: TreeMedicalCondition[] };
        if (cancelled) return;
        setConditions(body.conditions ?? []);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  const indexes = useMemo(
    () => (payload ? buildIndexes(payload) : null),
    [payload]
  );
  const ancestors = useMemo(
    () => (indexes ? collectAncestors(indexes, personId) : null),
    [indexes, personId]
  );

  // Conditions on the focal person or a direct ancestor, joined with
  // person + generation + line. Rows whose person isn't in the payload
  // are skipped — for non-admins that's exactly the hidden-person case,
  // so nothing leaks and we never render an "Unknown person" row.
  const rows = useMemo(() => {
    if (!indexes || !ancestors || !conditions) return null;
    const out: Array<{
      condition: TreeMedicalCondition;
      person: TreePerson;
      depth: number;
      lines: Set<AncestorLine>;
    }> = [];
    for (const c of conditions) {
      const info = ancestors.get(c.personId);
      if (!info) continue;
      const person = indexes.personById.get(c.personId);
      if (!person) continue;
      out.push({ condition: c, person, depth: info.depth, lines: info.lines });
    }
    return out;
  }, [indexes, ancestors, conditions]);

  const byCategory = useMemo(() => {
    if (!rows) return null;
    const m = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = (CATEGORY_ORDER as readonly string[]).includes(r.condition.category)
        ? r.condition.category
        : "other";
      const arr = m.get(key);
      if (arr) arr.push(r);
      else m.set(key, [r]);
    }
    // Within a category: closest generation first, then person name.
    for (const arr of m.values()) {
      arr.sort(
        (a, b) => a.depth - b.depth || a.person.name.localeCompare(b.person.name)
      );
    }
    return m;
  }, [rows]);

  const focal = indexes?.personById.get(personId) ?? null;

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 text-sm text-red-700">
        {t("healthLoadFailed")}
      </div>
    );
  }

  // Payload arrived but the URL's person isn't in it (mistyped id, or a
  // hidden person for a non-admin). Don't spin forever — offer the
  // picker so the user can recover.
  if (payload && indexes && !indexes.personById.has(personId)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
          {t("healthReportTitle")}
        </h1>
        <p className="mt-2 text-sm text-neutral-600">{t("noNodesFound")}</p>
        <div className="mt-4 w-64">
          <PersonPicker
            persons={payload.persons}
            excludeIds={new Set()}
            onPick={(id) => router.push(`/t/${treeId}/health/${id}`)}
          />
        </div>
      </div>
    );
  }

  if (!payload || !indexes || !byCategory || !focal) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="md" />
        <span className="ml-2 text-sm text-neutral-500">{t("loading")}</span>
      </div>
    );
  }

  const maternalCount =
    rows?.filter((r) => r.lines.has("maternal") && !r.lines.has("paternal")).length ?? 0;
  const paternalCount =
    rows?.filter((r) => r.lines.has("paternal") && !r.lines.has("maternal")).length ?? 0;

  return (
    <div data-perf-ready="true" className="mx-auto max-w-3xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
          {t("healthReportTitle")}
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          {t("healthReportIntro", { name: focal.name || "—" })}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-neutral-800">
            {t("healthReportFor", { name: focal.name || "—" })}
          </span>
          {pickerOpen ? (
            <div className="w-64">
              <PersonPicker
                persons={payload.persons}
                excludeIds={new Set([personId])}
                onPick={(id) => {
                  setPickerOpen(false);
                  router.push(`/t/${treeId}/health/${id}`);
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:border-neutral-400 hover:bg-neutral-50"
            >
              {t("healthChangePerson")}
            </button>
          )}
        </div>
        {rows && rows.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-neutral-600">
            <span className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5">
              {t("healthOccurrenceCount", { count: rows.length })}
            </span>
            {maternalCount > 0 ? (
              <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800">
                {t("lineMaternal")}: {maternalCount}
              </span>
            ) : null}
            {paternalCount > 0 ? (
              <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-800">
                {t("linePaternal")}: {paternalCount}
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      {rows && rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-neutral-300 px-4 py-10 text-center text-sm text-neutral-500">
          {t("healthNoConditions")}
        </div>
      ) : (
        <div className="space-y-4">
          {CATEGORY_ORDER.filter((cat) => byCategory.has(cat)).map((cat) => {
            const entries = byCategory.get(cat)!;
            return (
              <section
                key={cat}
                className="rounded-lg border border-neutral-200 bg-white"
              >
                <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-2.5">
                  <h2 className="text-sm font-semibold text-neutral-900">
                    {categoryLabel(cat, t)}
                  </h2>
                  <span className="text-xs text-neutral-500">
                    {t("healthOccurrenceCount", { count: entries.length })}
                  </span>
                </div>
                <ul className="divide-y divide-neutral-100">
                  {entries.map(({ condition, person, depth, lines }) => {
                    const line = lineLabel(lines, t);
                    // Age at onset is the most hereditary-relevant field
                    // the form collects; it was being fetched and then
                    // dropped on the floor. Same for the onset date.
                    const onsetParts: string[] = [];
                    const onsetDate = formatDateEuropean(condition.onsetDate);
                    if (onsetDate) onsetParts.push(onsetDate);
                    if (condition.onsetAge != null) {
                      // Carries its own label: this line is a dot-run,
                      // so a bare number next to the onset date would
                      // read as a second date.
                      onsetParts.push(
                        `${t("conditionOnsetAgeLabel")}: ${condition.onsetAge}`
                      );
                    }
                    return (
                      <li
                        key={condition.id}
                        className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-2.5 text-sm"
                      >
                        <span className="font-medium text-neutral-900">
                          {condition.conditionName}
                        </span>
                        <span className="text-neutral-600">
                          {person.name} {lifespan(person)}
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs">
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-600">
                            {generationLabel(depth, t)}
                          </span>
                          {line && depth > 0 ? (
                            <span
                              className={
                                lines.has("maternal") && lines.has("paternal")
                                  ? "rounded bg-violet-50 px-1.5 py-0.5 text-violet-800"
                                  : lines.has("maternal")
                                  ? "rounded bg-rose-50 px-1.5 py-0.5 text-rose-800"
                                  : lines.has("paternal")
                                  ? "rounded bg-sky-50 px-1.5 py-0.5 text-sky-800"
                                  : "rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-600"
                              }
                            >
                              {line}
                            </span>
                          ) : null}
                        </span>
                        {/* Onset rides the existing full-width line with
                            the notes rather than becoming another item
                            on the flex row above. Dutch renders "Leeftijd
                            bij ontstaan 62" — roughly double the English
                            — which was enough extra width to wrap the
                            ml-auto badge group onto its own line and
                            leave the list with ragged row heights. */}
                        {onsetParts.length || condition.notes ? (
                          <span className="w-full text-xs text-neutral-500">
                            {[...onsetParts, condition.notes]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <footer className="mt-8 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
        {t("healthReportDisclaimer")}
      </footer>
    </div>
  );
}
