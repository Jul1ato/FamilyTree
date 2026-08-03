"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { formatDateEuropean } from "@/lib/date";
import {
  createMedicalCondition,
  deleteMedicalCondition,
  updateMedicalCondition,
  type MedicalConditionEdits,
  type MedicalConditionRow,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import type { MedicalCategory } from "@/lib/validation/schemas";
import { useT } from "@/lib/i18n/context";
import { Spinner } from "@/components/ui/Spinner";
import DateInput from "./DateInput";
import {
  Field,
  FormError,
  PencilIcon,
  PlusIcon,
  RelationDetailRow,
  SectionHeader,
  TrashIcon,
  btnDangerCls,
  btnPrimaryCls,
  btnSecondaryCls,
  inputCls,
} from "./PersonDrawer";

// Clone of PersonDrawer's TimelineSection, adapted for medical
// conditions: no place resolution, no source_id — purely user-entered
// data, so the write path is a straight Zod-validated passthrough.

interface DrawerMedicalCondition {
  id: string;
  category: string;
  conditionName: string;
  onsetAge: number | null;
  onsetDate: string | null;
  notes: string | null;
  updatedAt?: string;
}

const MEDICAL_CATEGORIES: MedicalCategory[] = [
  "cardiovascular",
  "cancer",
  "metabolic",
  "neurological",
  "mental_health",
  "autoimmune",
  "respiratory",
  "genetic",
  "other",
];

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

// Sort key used by the RPC: onset_date asc nulls last, then created_at.
// We mirror the date half here so optimistic insert/update lands close
// to where the RPC would have placed it.
function compareConditions(
  a: DrawerMedicalCondition,
  b: DrawerMedicalCondition
): number {
  const ad = a.onsetDate;
  const bd = b.onsetDate;
  if (ad === bd) return 0;
  if (ad === null) return 1;
  if (bd === null) return -1;
  return ad < bd ? -1 : 1;
}

function rowToDrawerCondition(row: MedicalConditionRow): DrawerMedicalCondition {
  return {
    id: row.id,
    category: row.category,
    conditionName: row.conditionName,
    onsetAge: row.onsetAge,
    onsetDate: row.onsetDate,
    notes: row.notes,
    updatedAt: row.updatedAt,
  };
}

function emptyConditionEdits(): MedicalConditionEdits {
  return {
    category: "other",
    conditionName: "",
    onsetAge: null,
    onsetDate: "",
    notes: "",
  };
}

function conditionToEdits(c: DrawerMedicalCondition): MedicalConditionEdits {
  const category = (MEDICAL_CATEGORIES as string[]).includes(c.category)
    ? (c.category as MedicalCategory)
    : "other";
  return {
    category,
    conditionName: c.conditionName ?? "",
    onsetAge: c.onsetAge ?? null,
    onsetDate: c.onsetDate ?? "",
    notes: c.notes ?? "",
  };
}

export function MedicalSection({
  treeId,
  personId,
  editing,
  onSaved,
}: {
  treeId: string;
  personId: string;
  // Drawer-wide edit mode. Off = read-only: no add, no per-row edit or
  // delete. The list itself is always visible.
  editing: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  // Which person `conditions` holds rows for. Everything below renders
  // the list only while this equals personId, which is what guarantees
  // one person's medical data can never appear under another's name.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [conditions, setConditions] = useState<DrawerMedicalCondition[]>([]);
  // Which person the load failed for — an id rather than a boolean, so a
  // failure on one person can't be mistaken for a failure on the next.
  const [errorFor, setErrorFor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Bumped by the retry button to re-run the load effect.
  const [reloadKey, setReloadKey] = useState(0);
  // id of the row currently in edit mode, or "__new__" for the add form.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, startDeleteTransition] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // The person currently on screen, readable from callbacks that were
  // created for an earlier one. Async work started before a person
  // switch resolves *after* it, and without this check it would write
  // the old person's rows into the new person's list.
  const shownPersonRef = useRef(personId);

  const refetch = useCallback(async () => {
    const target = personId;
    try {
      const res = await fetch(`/api/persons/${target}/medical`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { conditions: DrawerMedicalCondition[] };
      if (shownPersonRef.current !== target) return;
      setConditions(body.conditions ?? []);
      setLoadedFor(target);
    } catch {
      // Swallow — silent refetch.
    }
  }, [personId]);

  useEffect(() => {
    let cancelled = false;
    shownPersonRef.current = personId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(true);
    setEditingId(null);
    setDeleteError(null);
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}/medical`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          setErrorFor(personId);
          return;
        }
        const body = (await res.json()) as { conditions: DrawerMedicalCondition[] };
        if (cancelled) return;
        setConditions(body.conditions ?? []);
        setLoadedFor(personId);
        setErrorFor(null);
      } catch {
        if (!cancelled) setErrorFor(personId);
      } finally {
        if (!cancelled) setPending(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personId, reloadKey]);

  // Both are compared against personId rather than reset on every run:
  // clearing them at the top of the effect only takes effect a render
  // later, which briefly attributed the previous person's error — and an
  // empty list — to this one.
  const ready = loadedFor === personId;
  const failed = !ready && errorFor === personId;

  // Invisible until this person's rows are in, so the drawer doesn't
  // flash an empty medical section. A failed load is the exception:
  // returning null there hid the whole section — no header, no Add
  // button, no hint anything was wrong, and no way to record a condition
  // until the drawer was reopened.
  if (!ready && !failed) return null;
  // Nothing recorded, nobody editing: no section at all. Most people in
  // an imported tree have no conditions, so a header over "No medical
  // conditions yet." was a standing line in almost every drawer that
  // only ever said "no". Edit mode still shows it, with the dashed Add
  // button. The ancestor health report used to hang off the bottom of
  // this section and is now in the drawer footer, where it survives this
  // section disappearing — see the comment there.
  if (ready && !editing && conditions.length === 0 && editingId === null)
    return null;

  function handleSaved(row: MedicalConditionRow, replacingId: string | null) {
    // A save started before a person switch still resolves into this
    // callback. Without the guard the saved row lands in the list of
    // whoever is on screen now.
    if (shownPersonRef.current !== personId) return;
    setConditions((prev) => {
      const next = prev.filter((x) => x.id !== row.id && x.id !== replacingId);
      next.push(rowToDrawerCondition(row));
      next.sort(compareConditions);
      return next;
    });
    setEditingId(null);
    onSaved();
  }

  function handleDeleted(id: string) {
    setConditions((prev) => prev.filter((x) => x.id !== id));
    setEditingId(null);
  }

  function handleRowDelete(id: string) {
    setDeleteError(null);
    setDeletingId(id);
    startDeleteTransition(async () => {
      const result = await deleteMedicalCondition(treeId, id);
      // Cleared before the guard so a row can't be left spinning forever
      // if the user navigates away mid-delete and comes back.
      setDeletingId(null);
      // Same guard as handleSaved: a delete that resolves after a person
      // switch would otherwise raise its error banner over whoever is on
      // screen now. The list self-corrects on the refetch that runs when
      // this person is opened again.
      if (shownPersonRef.current !== personId) return;
      if (result.ok || result.error === "not_found") {
        handleDeleted(id);
      } else {
        setDeleteError(result.message);
      }
    });
  }

  // No adding while the list is unknown — a new row would sit in a list
  // we couldn't read, which reads as "this is everything" when it isn't.
  const showAddButton = editing && !failed && editingId !== "__new__";

  return (
    // Own top rule rather than a wrapper in the drawer, which would
    // outlive the section as a stray hairline when it hides itself.
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
      <SectionHeader
        action={
          showAddButton ? (
            <button
              type="button"
              onClick={() => setEditingId("__new__")}
              aria-label={t("addCondition")}
              title={t("addCondition")}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-200"
            >
              <PlusIcon className="h-3.5 w-3.5" />
            </button>
          ) : null
        }
      >
        {t("medicalSection")}
      </SectionHeader>

      {deleteError ? (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          {deleteError}
        </div>
      ) : null}

      {failed ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
          {t("medicalLoadFailed")}{" "}
          {/* The banner stays put while the retry runs — clearing the
              error first would drop the section out of the tree mid
              fetch, which reads as the button having broken the page. */}
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={pending}
            className="font-medium underline underline-offset-2 hover:text-amber-900 disabled:no-underline disabled:opacity-60"
          >
            {pending ? t("loading") : t("retryLoad")}
          </button>
        </div>
      ) : conditions.length === 0 && editingId !== "__new__" ? (
        // Only reachable in edit mode — read mode with an empty list
        // returned null above.
        <button
          type="button"
          onClick={() => setEditingId("__new__")}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 px-3 py-4 text-xs text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {t("addCondition")}
        </button>
      ) : (
        <ol className="space-y-1">
          {conditions.map((c) =>
            editing && editingId === c.id ? (
              <li key={c.id} className="py-1">
                <MedicalConditionForm
                  treeId={treeId}
                  personId={personId}
                  condition={c}
                  onCancel={() => setEditingId(null)}
                  onSaved={(row) => handleSaved(row, c.id)}
                  onDeleted={() => handleDeleted(c.id)}
                  onConflict={async () => {
                    await refetch();
                    setEditingId(null);
                  }}
                />
              </li>
            ) : (
              <ConditionRow
                key={c.id}
                condition={c}
                readOnly={!editing}
                onEdit={() => setEditingId(c.id)}
                onDelete={() => handleRowDelete(c.id)}
                deleting={deletingId === c.id}
              />
            )
          )}
          {editingId === "__new__" ? (
            <li className="py-1">
              <MedicalConditionForm
                treeId={treeId}
                personId={personId}
                condition={null}
                onCancel={() => setEditingId(null)}
                onSaved={(row) => handleSaved(row, null)}
                onDeleted={() => setEditingId(null)}
                onConflict={async () => {
                  await refetch();
                  setEditingId(null);
                }}
              />
            </li>
          ) : null}
        </ol>
      )}
    </section>
  );
}

function ConditionRow({
  condition: c,
  readOnly,
  onEdit,
  onDelete,
  deleting,
}: {
  condition: DrawerMedicalCondition;
  // Drawer is not in edit mode — show the row, hide its controls.
  readOnly?: boolean;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);

  const onset = formatDateEuropean(c.onsetDate);

  // Same card as a relation: the condition names itself on the first
  // line, and every other fact arrives with its own label. The old row
  // put an uppercase category chip *before* the name and ran the rest
  // together with dots — "OVERIG Spanning · 1998 · at home", which
  // reads as though the chip were the entry and leaves the reader
  // guessing what the bare date means.
  return (
    <li className="rounded-md border border-neutral-200 px-2 py-1 text-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 flex-1 break-words pt-0.5 text-neutral-900">
          {c.conditionName}
        </span>
        {readOnly ? null : confirming ? (
          <div className="flex shrink-0 items-center gap-1 pt-0.5">
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
            >
              {deleting ? <Spinner size="xs" tone="white" /> : t("yesDelete")}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={deleting}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
            >
              {t("cancel")}
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
            <button
              type="button"
              onClick={onEdit}
              title={t("editConditionTitle")}
              aria-label={t("editConditionTitle")}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
            >
              <PencilIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              title={t("deleteConditionTitle")}
              aria-label={t("deleteConditionTitle")}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-400 hover:bg-red-50 hover:text-red-600 focus:outline-none focus:ring-2 focus:ring-red-100"
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <dl className="mt-1.5 divide-y divide-neutral-100 border-t border-neutral-100 pt-0.5">
        <RelationDetailRow
          label={t("conditionCategoryLabel")}
          value={categoryLabel(c.category, t)}
        />
        {onset ? (
          <RelationDetailRow
            label={t("conditionOnsetDateLabel")}
            value={onset}
          />
        ) : null}
        {c.onsetAge != null ? (
          <RelationDetailRow
            label={t("conditionOnsetAgeLabel")}
            value={String(c.onsetAge)}
          />
        ) : null}
        {c.notes ? (
          <RelationDetailRow label={t("notes")} value={c.notes} />
        ) : null}
      </dl>
    </li>
  );
}

function MedicalConditionForm({
  treeId,
  personId,
  condition,
  onCancel,
  onSaved,
  onDeleted,
  onConflict,
}: {
  treeId: string;
  personId: string;
  condition: DrawerMedicalCondition | null;
  onCancel: () => void;
  onSaved: (row: MedicalConditionRow) => void;
  onDeleted: () => void;
  onConflict: () => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [form, setForm] = useState<MedicalConditionEdits>(
    condition ? conditionToEdits(condition) : emptyConditionEdits()
  );
  const isCreate = condition === null;

  function save() {
    setError(null);
    startTransition(async () => {
      if (isCreate) {
        const result = await createMedicalCondition(treeId, personId, form);
        if (result.ok) {
          onSaved(result.condition);
        } else {
          setError(result.message);
        }
        return;
      }
      const result = await updateMedicalCondition(
        treeId,
        condition!.id,
        condition!.updatedAt ?? "",
        form
      );
      if (result.ok) {
        onSaved(result.condition);
      } else if (result.error === "conflict" || result.error === "not_found") {
        // Both mean the local copy is stale; refetching is the fix.
        setError(result.message);
        onConflict();
      } else {
        setError(result.message);
      }
    });
  }

  function doDelete() {
    if (isCreate || !condition) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteMedicalCondition(treeId, condition.id);
      if (result.ok || result.error === "not_found") {
        onDeleted();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs"
    >
      <Field label={t("conditionCategoryLabel")}>
        <select
          value={form.category}
          onChange={(e) =>
            setForm({ ...form, category: e.target.value as MedicalCategory })
          }
          className={inputCls}
        >
          {MEDICAL_CATEGORIES.map((k) => (
            <option key={k} value={k}>
              {categoryLabel(k, t)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("conditionNameLabel")}>
        <input
          value={form.conditionName}
          onChange={(e) => setForm({ ...form, conditionName: e.target.value })}
          required
          maxLength={200}
          className={inputCls}
        />
      </Field>
      {/* Date and age each get their own row. DateInput is three
          controls wide, so in the 360px drawer it overflows a half
          column and collides with whatever sits beside it. */}
      <Field label={t("conditionOnsetDateLabel")}>
        <DateInput
          value={form.onsetDate}
          onChange={(iso) => setForm({ ...form, onsetDate: iso })}
          ariaLabel={t("conditionOnsetDateLabel")}
        />
      </Field>
      <Field label={t("conditionOnsetAgeLabel")}>
        <input
          type="number"
          min={0}
          max={150}
          step={1}
          value={form.onsetAge ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            setForm({ ...form, onsetAge: v === "" ? null : Number(v) });
          }}
          // max-w rather than w- so it overrides inputCls's w-full
          // regardless of stylesheet order.
          className={`${inputCls} max-w-[6rem]`}
        />
      </Field>
      <Field label={t("notes")}>
        <textarea
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          rows={2}
          maxLength={2000}
          className={inputCls}
        />
      </Field>

      {error ? <FormError>{error}</FormError> : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="submit" disabled={pending} className={btnPrimaryCls}>
          {pending ? <Spinner size="xs" tone="white" label={t("saving")} /> : null}
          {pending ? t("saving") : t("save")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className={btnSecondaryCls}
        >
          {t("cancel")}
        </button>
        {!isCreate ? (
          confirmingDelete ? (
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11px] text-neutral-600">
                {t("confirmDeleteCondition")}
              </span>
              <button
                type="button"
                onClick={doDelete}
                disabled={pending}
                className="inline-flex h-8 items-center rounded-md bg-red-600 px-2.5 text-[11px] font-medium text-white shadow-sm transition-colors hover:bg-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("yesDelete")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={pending}
                className={btnSecondaryCls}
              >
                {t("cancel")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={pending}
              className={`${btnDangerCls} ml-auto`}
            >
              {t("deleteConditionTitle")}
            </button>
          )
        ) : null}
      </div>
    </form>
  );
}
