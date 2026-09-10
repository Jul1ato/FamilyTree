"use client";
import { assessFacts, type FactField } from "@/lib/records/facts";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useT } from "@/lib/i18n/context";
import { eventKindLabel } from "@/lib/changes/field-labels";
import {
  allowedModes,
  clampMode,
  type ApplyMode,
} from "@/lib/records/ai-settings";
import {
  applyModeAnalogy,
  applyModeDescription,
  applyModeLabel,
  confidenceLabel,
  matchReasonLabel,
  personFieldLabel,
  personRoleLabel,
  providerLabel,
  recordTypeLabel,
} from "@/lib/records/labels";
import type {
  MatchCandidate,
  ReviewPersonItem,
  ReviewPlan,
  ReviewSource,
} from "@/lib/records/plan";
import {
  applyReviewPlan,
  autoApplicableCount,
  defaultSelections,
  type ApplyItemResult,
  type ApplySelections,
  type ApplySummary,
  type PersonSelection,
} from "@/lib/records/apply";
import type { ProposedPersonFields } from "@/lib/ai/proposals";

// The one review surface. A scanned certificate and a record found in an
// archive index arrive here as the same ReviewPlan and are reviewed the
// same way, because from the family's point of view they are the same
// question: is this us, and what does it add?
//
// Legacy automatic links now open explicit review. Every selected change and its
// citation is committed by one authenticated transaction.

interface Props {
  treeId: string;
  draftId?: string;
  hintId?: string;
  savedSelections?: ApplySelections;
  onDraftChange?: (selections: ApplySelections) => void | Promise<void>;
  plan: ReviewPlan;
  /** From tree_ai_settings — the default AND the ceiling. */
  modeCeiling: ApplyMode;
  /** Seeds the switcher above the tree's own default — the mode picker's
   *  session mode, when this panel is opened from the chat popup instead
   *  of the standalone page. Still clamped to modeCeiling. */
  initialMode?: ApplyMode;
  /** Set for a scan: the proxied image URL to show beside the review. */
  scanUrl?: string | null;
  /** Set when this plan came from a Vondsten find — names the implicit
   *  accept-on-apply in the header, since there is no separate
   *  confirmation step for it. */
  fromHint?: boolean;
  onDone?: (summary: ApplySummary) => void;
}

type Phase = "review" | "applying" | "done";

export function RecordReviewPanel({
  treeId,
  draftId,
  hintId,
  savedSelections,
  onDraftChange,
  plan,
  modeCeiling: requestedCeiling,
  initialMode,
  scanUrl,
  fromHint,
  onDone,
}: Props) {
  const t = useT();
  const modeCeiling = requestedCeiling === "auto" ? "review" : requestedCeiling;
  const [mode, setMode] = useState<ApplyMode>(() =>
    clampMode(initialMode ?? modeCeiling, modeCeiling),
  );
  const [selections, setSelections] = useState<ApplySelections>(
    () =>
      savedSelections ??
      defaultSelections(
        plan,
        clampMode(initialMode ?? modeCeiling, modeCeiling),
      ),
  );
  const [source, setSource] = useState<ReviewSource>(
    savedSelections?.source ?? plan.source,
  );
  const [phase, setPhase] = useState<Phase>("review");
  const [progress, setProgress] = useState<ApplyItemResult[]>([]);
  const [summary, setSummary] = useState<ApplySummary | null>(null);
  const [step, setStep] = useState(0);
  const [showTranscript, setShowTranscript] = useState(false);
  const modes = useMemo(() => allowedModes(modeCeiling), [modeCeiling]);
  const autoCount = useMemo(() => autoApplicableCount(plan), [plan]);

  const pendingDraft = useRef<ApplySelections | null>(null);
  const draftCallback = useRef(onDraftChange);

  const run = useCallback(
    async (chosen: ApplySelections) => {
      setPhase("applying");
      pendingDraft.current = null;
      try {
        await draftCallback.current?.({ ...chosen, source });
      } catch {
        setPhase("review");
        return; // The workspace exposes the save conflict; no stale approval follows.
      }
      setProgress([]);
      const result = await applyReviewPlan(
        treeId,
        plan,
        { ...chosen, source },
        {
          draftId,
          hintId,
          onProgress: (item) => setProgress((prev) => [...prev, item]),
        },
      );
      setSummary(result);
      setPhase("done");
      onDone?.(result);
    },
    [treeId, draftId, hintId, plan, source, onDone],
  );

  useEffect(() => {
    draftCallback.current = onDraftChange;
  }, [onDraftChange]);
  useEffect(() => {
    if (phase !== "review") return;
    pendingDraft.current = { ...selections, source };
    const timer = setTimeout(() => {
      const latest = pendingDraft.current;
      pendingDraft.current = null;
      if (latest)
        void Promise.resolve(draftCallback.current?.(latest)).catch(() => {});
    }, 500);
    return () => clearTimeout(timer);
  }, [selections, source, phase]);
  useEffect(
    () => () => {
      // Closing the dialog must not discard an edit made during the debounce window.
      const latest = pendingDraft.current;
      pendingDraft.current = null;
      if (latest)
        void Promise.resolve(draftCallback.current?.(latest)).catch(() => {});
    },
    [],
  );

  // Records always require explicit human approval, including legacy auto links.
  function switchMode(next: ApplyMode) {
    const safe = clampMode(next, modeCeiling);
    setMode(safe);
    setStep(0);
    setSelections(defaultSelections(plan, safe));
  }

  function setPerson(ref: string, next: Partial<PersonSelection>) {
    setSelections((prev) => ({
      ...prev,
      persons: {
        ...prev.persons,
        [ref]: {
          ...(prev.persons[ref] ?? {
            decision: { kind: "skip" },
            overwrite: [],
          }),
          ...next,
        },
      },
      source,
      relations:
        next.decision?.kind === "skip"
          ? prev.relations.filter(
              (i) =>
                plan.relations[i].person1Ref !== ref &&
                plan.relations[i].person2Ref !== ref,
            )
          : prev.relations,
      events:
        next.decision?.kind === "skip"
          ? prev.events.filter((i) => plan.events[i].personRef !== ref)
          : prev.events,
    }));
  }

  function toggleIndex(list: "relations" | "events", index: number) {
    setSelections((prev) => {
      const current = prev[list];
      return {
        ...prev,
        [list]: current.includes(index)
          ? current.filter((i) => i !== index)
          : [...current, index].sort((a, b) => a - b),
      };
    });
  }

  const chosenCount = Object.values(selections.persons).filter(
    (s) => s.decision.kind !== "skip",
  ).length;

  // ── Applying / done ─────────────────────────────────────────────────

  if (phase === "applying" || phase === "done") {
    return (
      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">
          {phase === "applying" ? t("recApplying") : t("recAppliedTitle")}
        </h3>
        <ul className="mt-3 space-y-1 text-[13px]">
          {progress.map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              <span
                aria-hidden
                className={
                  item.status === "applied"
                    ? "text-emerald-700"
                    : item.status === "failed"
                      ? "text-red-700"
                      : "text-neutral-400"
                }
              >
                {item.status === "applied"
                  ? "✓"
                  : item.status === "failed"
                    ? "✕"
                    : "–"}
              </span>
              <span className="min-w-0 text-neutral-700">
                {resultSentence(item, t)}
                {item.message ? (
                  <span className="block text-xs text-red-700">
                    {item.message}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>

        {summary ? (
          <div className="mt-4 space-y-2 border-t border-neutral-100 pt-3 text-[13px]">
            <p className="text-neutral-800">
              {t("recSummaryCounts", {
                applied: summary.applied,
                skipped: summary.skipped,
                failed: summary.failed,
              })}
            </p>
            {/* Sources sit outside change_log (the 0047 decision), so the
                undo the rest of this enjoys does not cover the citation.
                Saying so beats letting somebody discover it. */}
            <p className="text-xs text-neutral-500">
              {t("recSourceNotUndoable")}
            </p>
            <Link
              href={`/t/${treeId}/changes`}
              className="inline-block text-xs text-neutral-600 underline"
            >
              {t("recOpenHistory")} <span aria-hidden>→</span>
            </Link>
          </div>
        ) : null}
      </section>
    );
  }

  // ── Reviewing ───────────────────────────────────────────────────────

  const visiblePersons =
    mode === "confirm_each" ? plan.persons.slice(step, step + 1) : plan.persons;

  return (
    <section className="space-y-4">
      <header className="rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-neutral-900">
              {recordTypeLabel(plan.record.recordType, t)}
              {plan.record.placeText ? ` — ${plan.record.placeText}` : ""}
              {plan.record.recordDateRaw
                ? `, ${plan.record.recordDateRaw}`
                : ""}
            </h3>
            <p className="mt-0.5 text-xs text-neutral-500">
              {t("recFoundVia", {
                provider: providerLabel(
                  plan.provenance.kind === "scan"
                    ? "scan"
                    : plan.provenance.provider,
                  t,
                ),
              })}
              {plan.provenance.kind === "provider" && plan.provenance.url ? (
                <>
                  {" · "}
                  <a
                    href={plan.provenance.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {t("recOpenAtProvider")}
                  </a>
                </>
              ) : null}
              {plan.archiveScan?.viewerUrl ? (
                <>
                  {" · "}
                  <a
                    href={plan.archiveScan.viewerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {t("recViewScan")}
                  </a>
                </>
              ) : null}
            </p>
          </div>
          <ModeSwitcher modes={modes} mode={mode} onChange={switchMode} />
        </div>

        {fromHint ? (
          <p className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs leading-snug text-neutral-600">
            {t("recHintApplyNote")}
          </p>
        ) : null}

        {plan.record.confidenceNote ? (
          <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-snug text-amber-900">
            {plan.record.confidenceNote}
          </p>
        ) : null}

        <p className="mt-2 text-xs text-neutral-500">
          {applyModeDescription(mode, t)}
          {mode === "auto"
            ? ` ${t("recModeAutoCount", { count: autoCount })}`
            : ""}
        </p>

        {plan.record.transcript ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="text-xs text-neutral-600 underline"
            >
              {showTranscript ? t("recHideTranscript") : t("recShowTranscript")}
            </button>
            {showTranscript ? (
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-[12px] leading-relaxed text-neutral-700">
                {plan.record.transcript}
              </pre>
            ) : null}
          </div>
        ) : null}

        {scanUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={scanUrl}
            alt={t("recScanAlt")}
            className="mt-3 max-h-80 w-full rounded-md border border-neutral-200 object-contain"
          />
        ) : null}
      </header>

      <div className="space-y-3">
        {visiblePersons.map((item) => (
          <PersonCard
            key={item.ref}
            item={item}
            selection={
              selections.persons[item.ref] ?? {
                decision: { kind: "skip" },
                overwrite: [],
              }
            }
            onChange={(next) => setPerson(item.ref, next)}
          />
        ))}
      </div>

      {mode === "confirm_each" ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-700 disabled:opacity-40"
          >
            {t("recPrevious")}
          </button>
          <button
            type="button"
            onClick={() =>
              setStep((s) => Math.min(plan.persons.length - 1, s + 1))
            }
            disabled={step >= plan.persons.length - 1}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-700 disabled:opacity-40"
          >
            {t("recNext")}
          </button>
          <span className="text-xs text-neutral-500">
            {t("recStepOf", { step: step + 1, total: plan.persons.length })}
          </span>
        </div>
      ) : null}

      {plan.relations.length > 0 ? (
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t("recRelations")}
          </h4>
          <ul className="mt-2 space-y-1.5">
            {plan.relations.map((relation, i) => (
              <li key={i}>
                <label className="flex cursor-pointer items-start gap-2 text-[13px] text-neutral-800">
                  <input
                    type="checkbox"
                    checked={selections.relations.includes(i)}
                    disabled={
                      !selections.persons[relation.person1Ref] ||
                      !selections.persons[relation.person2Ref] ||
                      selections.persons[relation.person1Ref].decision.kind ===
                        "skip" ||
                      selections.persons[relation.person2Ref].decision.kind ===
                        "skip"
                    }
                    onChange={() => toggleIndex("relations", i)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
                  />
                  <span>
                    {relation.kind === "parent_child"
                      ? t("recRelationParent", {
                          child: nameOf(plan, relation.person1Ref),
                          parent: nameOf(plan, relation.person2Ref),
                        })
                      : t("recRelationPartner", {
                          one: nameOf(plan, relation.person1Ref),
                          two: nameOf(plan, relation.person2Ref),
                        })}
                    {relation.marriageDateRaw ? (
                      <span className="text-neutral-500">
                        {" "}
                        · {relation.marriageDateRaw}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plan.events.length > 0 ? (
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t("recEvents")}
          </h4>
          <ul className="mt-2 space-y-1.5">
            {plan.events.map((event, i) => (
              <li key={i}>
                <label className="flex cursor-pointer items-start gap-2 text-[13px] text-neutral-800">
                  <input
                    type="checkbox"
                    checked={selections.events.includes(i)}
                    disabled={
                      !selections.persons[event.personRef] ||
                      selections.persons[event.personRef].decision.kind ===
                        "skip"
                    }
                    onChange={() => toggleIndex("events", i)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
                  />
                  <span>
                    {eventKindLabel(event.eventKind, t)} —{" "}
                    {nameOf(plan, event.personRef)}
                    <span className="text-neutral-500">
                      {[
                        event.eventDateRaw,
                        event.placeText,
                        event.profession,
                        event.residence,
                      ]
                        .filter(Boolean)
                        .map((s) => ` · ${s}`)
                        .join("")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t("recSource")}
        </h4>
        <p className="mt-1 text-xs text-neutral-500">{t("recSourceHelp")}</p>
        <div className="mt-3 space-y-2">
          <LabelledInput
            label={t("recSourceTitle")}
            value={source.title}
            onChange={(v) => setSource((s) => ({ ...s, title: v }))}
            maxLength={300}
          />
          <LabelledInput
            label={t("recSourceCitation")}
            value={source.citation}
            onChange={(v) => setSource((s) => ({ ...s, citation: v }))}
            maxLength={2000}
          />
          <LabelledInput
            label={t("recSourceUrl")}
            value={source.url}
            onChange={(v) => setSource((s) => ({ ...s, url: v }))}
            maxLength={2048}
          />
        </div>
        <p className="mt-3 text-[13px] text-neutral-700">
          {t("recSourceWrite")}
        </p>
      </section>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void run(selections)}
          disabled={chosenCount === 0 || !source.title.trim()}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t("recApply", { count: chosenCount })}
        </button>
        <p className="text-xs text-neutral-500">{t("recApplyHint")}</p>
      </div>
    </section>
  );
}

// ── The Shift+Tab ────────────────────────────────────────────────────

function ModeSwitcher({
  modes,
  mode,
  onChange,
}: {
  modes: ApplyMode[];
  mode: ApplyMode;
  onChange: (next: ApplyMode) => void;
}) {
  const t = useT();
  return (
    <div
      role="radiogroup"
      aria-label={t("recModeLabel")}
      className="flex shrink-0 rounded-md border border-neutral-300 p-0.5"
    >
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={m === mode}
          title={`${applyModeDescription(m, t)} (${applyModeAnalogy(m, t)})`}
          onClick={() => onChange(m)}
          className={[
            "rounded px-2.5 py-1 text-xs transition-colors",
            m === mode
              ? "bg-neutral-900 font-medium text-white"
              : "text-neutral-600 hover:bg-neutral-100",
          ].join(" ")}
        >
          {applyModeLabel(m, t)}
        </button>
      ))}
    </div>
  );
}

// ── One person on the document ───────────────────────────────────────

function PersonCard({
  item,
  selection,
  onChange,
}: {
  item: ReviewPersonItem;
  selection: PersonSelection;
  onChange: (next: Partial<PersonSelection>) => void;
}) {
  const t = useT();
  const chosen = selection.decision;
  const activeCandidate =
    chosen.kind === "match"
      ? (item.candidates.find((c) => c.personId === chosen.personId) ?? null)
      : null;

  const factAssessments = activeCandidate ? assessFacts(item.fieldUpdates, {
    birthPlace: activeCandidate.snapshot.birthPlace, deathPlace: activeCandidate.snapshot.deathPlace,
    birthDateRaw: activeCandidate.birth, deathDateRaw: activeCandidate.death,
  }) : [];
  const fieldEntries = Object.entries(item.fieldUpdates).filter(
    ([, v]) => v !== undefined && v !== null && v !== "",
  ) as Array<[keyof ProposedPersonFields, string | boolean]>;

  return (
    <article className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 className="text-sm font-semibold text-neutral-900">
          {item.displayName}
        </h4>
        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600">
          {personRoleLabel(item.role, t)}
        </span>
        <span
          className={[
            "rounded px-1.5 py-0.5 text-[11px]",
            item.confidence === "low"
              ? "bg-amber-100 text-amber-900"
              : "bg-neutral-100 text-neutral-600",
          ].join(" ")}
        >
          {confidenceLabel(item.confidence, t)}
        </span>
      </div>
      {item.notes ? (
        <p className="mt-1 text-xs text-neutral-500">{item.notes}</p>
      ) : null}

      {fieldEntries.length > 0 ? (
        <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-[12px]">
          {fieldEntries.map(([field, value]) => (
            <div key={field} className="contents">
              <dt className="text-neutral-500">{personFieldLabel(field, t)}</dt>
              <dd className="text-neutral-800">
                {typeof value === "boolean" ? t("recDeceased") : value}
                {factAssessments.filter(f => f.field === field as FactField).map(f => <span key={f.field} className="ml-2 text-xs text-stone-500">{t(f.status === "recorded" ? "findsFactRecorded" : f.status === "new" ? "findsFactNew" : "findsFactConflict")}</span>)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="mt-3 space-y-1.5">
        {item.candidates.map((candidate) => (
          <CandidateRow
            key={candidate.personId}
            candidate={candidate}
            groupName={`decision-${item.ref}`}
            checked={
              chosen.kind === "match" && chosen.personId === candidate.personId
            }
            onSelect={() =>
              onChange({
                decision: { kind: "match", personId: candidate.personId },
                overwrite: [],
              })
            }
          />
        ))}

        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-neutral-800">
          <input
            type="radio"
            name={`decision-${item.ref}`}
            checked={chosen.kind === "create"}
            onChange={() =>
              onChange({ decision: { kind: "create" }, overwrite: [] })
            }
            className="h-4 w-4 accent-neutral-900"
          />
          {t("recCreateNew")}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-neutral-500">
          <input
            type="radio"
            name={`decision-${item.ref}`}
            checked={chosen.kind === "skip"}
            onChange={() =>
              onChange({ decision: { kind: "skip" }, overwrite: [] })
            }
            className="h-4 w-4 accent-neutral-900"
          />
          {t("recSkip")}
        </label>
      </div>

      {activeCandidate && activeCandidate.conflicts.length > 0 ? (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            {t("recConflicts")}
          </p>
          <p className="mt-0.5 text-xs text-amber-900">
            {t("recConflictsHelp")}
          </p>
          <ul className="mt-2 space-y-1">
            {activeCandidate.conflicts.map((conflict) => (
              <li key={conflict.field}>
                <label className="flex cursor-pointer items-start gap-2 text-[12px] text-neutral-800">
                  <input
                    type="checkbox"
                    checked={selection.overwrite.includes(conflict.field)}
                    onChange={(e) =>
                      onChange({
                        overwrite: e.target.checked
                          ? [...selection.overwrite, conflict.field]
                          : selection.overwrite.filter(
                              (f) => f !== conflict.field,
                            ),
                      })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
                  />
                  <span>
                    <span className="text-neutral-500">
                      {personFieldLabel(conflict.field, t)}:{" "}
                    </span>
                    {conflict.current} <span aria-hidden>→</span>{" "}
                    {conflict.proposed}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

function CandidateRow({
  candidate,
  groupName,
  checked,
  onSelect,
}: {
  candidate: MatchCandidate;
  /** Shared with "create" and "skip" — one answer per person, not three. */
  groupName: string;
  checked: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  const years = [candidate.birth, candidate.death].filter(Boolean).join(" – ");
  return (
    <label className="flex cursor-pointer items-start gap-2 text-[13px] text-neutral-800">
      <input
        type="radio"
        name={groupName}
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 h-4 w-4 shrink-0 accent-neutral-900"
      />
      <span className="min-w-0">
        {candidate.name}
        {years ? <span className="text-neutral-500"> ({years})</span> : null}
        {candidate.reasons.length > 0 ? (
          <span className="ml-1 text-[11px] text-neutral-500">
            {candidate.reasons.map((r) => matchReasonLabel(r, t)).join(", ")}
          </span>
        ) : null}
      </span>
    </label>
  );
}

function LabelledInput({
  label,
  value,
  onChange,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  maxLength: number;
}) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <input
        type="text"
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-[13px] outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
      />
    </label>
  );
}

function nameOf(plan: ReviewPlan, ref: string): string {
  return plan.persons.find((p) => p.ref === ref)?.displayName ?? ref;
}

function resultSentence(
  item: ApplyItemResult,
  t: ReturnType<typeof useT>,
): string {
  switch (item.kind) {
    case "person_create":
      return t("recResultPersonCreate", { name: item.name });
    case "person_match":
      return t("recResultPersonMatch", { name: item.name });
    case "fields":
      return t("recResultFields", { name: item.name });
    case "relation":
      return t("recResultRelation", { name: item.name });
    case "event":
      return t("recResultEvent", { name: item.name });
    default:
      return t("recResultSource");
  }
}
