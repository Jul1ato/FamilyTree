"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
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
  PencilIcon,
  PlusIcon,
  SectionHeader,
  TrashIcon,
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
}: {
  treeId: string;
  personId: string;
}) {
  const t = useT();
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [conditions, setConditions] = useState<DrawerMedicalCondition[]>([]);
  const [loading, setLoading] = useState(false);
  // id of the row currently in edit mode, or "__new__" for the add form.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, startDeleteTransition] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    try {
      const res = await fetch(`/api/persons/${personId}/medical`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { conditions: DrawerMedicalCondition[] };
      setConditions(body.conditions ?? []);
    } catch {
      // Swallow — silent refetch.
    }
  }, [personId]);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setEditingId(null);
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}/medical`, {
          cache: "no-store",
        });
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as { conditions: DrawerMedicalCondition[] };
        if (cancelled) return;
        setConditions(body.conditions ?? []);
        setLoadedFor(personId);
      } catch {
        // Silent — section just won't render. The drawer is still usable.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personId]);

  if (loadedFor !== personId) return null;

  function handleSaved(row: MedicalConditionRow, replacingId: string | null) {
    setConditions((prev) => {
      const next = prev.filter((x) => x.id !== row.id && x.id !== replacingId);
      next.push(rowToDrawerCondition(row));
      next.sort(compareConditions);
      return next;
    });
    setEditingId(null);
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
      if (result.ok || result.error === "not_found") {
        handleDeleted(id);
      } else {
        setDeleteError(result.message);
      }
      setDeletingId(null);
    });
  }

  const showAddButton = editingId !== "__new__";

  return (
    <section className="px-4 pt-3 pb-4">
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

      {conditions.length === 0 && editingId !== "__new__" ? (
        <button
          type="button"
          onClick={() => setEditingId("__new__")}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 px-3 py-4 text-xs text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {t("addCondition")}
        </button>
      ) : (
        <ol className="divide-y divide-neutral-100">
          {conditions.map((c) =>
            editingId === c.id ? (
              <li key={c.id} className="py-2">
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
                onEdit={() => setEditingId(c.id)}
                onDelete={() => handleRowDelete(c.id)}
                deleting={deletingId === c.id}
              />
            )
          )}
          {editingId === "__new__" ? (
            <li className="py-2">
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
      {loading ? (
        <div className="mt-2 text-xs text-neutral-400">{t("loading")}</div>
      ) : null}
      {conditions.length > 0 ? (
        <Link
          href={`/t/${treeId}/health/${personId}`}
          className="mt-3 inline-block text-[11px] text-neutral-500 hover:text-neutral-800"
        >
          {t("viewHealthReport")}
        </Link>
      ) : null}
    </section>
  );
}

function ConditionRow({
  condition: c,
  onEdit,
  onDelete,
  deleting,
}: {
  condition: DrawerMedicalCondition;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);

  const metaParts: string[] = [];
  const onset = formatDateEuropean(c.onsetDate);
  if (onset) metaParts.push(onset);
  if (c.onsetAge != null) metaParts.push(`${t("conditionOnsetAgeLabel")}: ${c.onsetAge}`);
  if (c.notes) metaParts.push(c.notes);

  return (
    <li className="flex items-start gap-2 py-2 text-xs text-neutral-700">
      <div className="min-w-0 flex-1 pt-1">
        <span className="rounded bg-neutral-100 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
          {categoryLabel(c.category, t)}
        </span>
        <span className="ml-1.5 font-medium text-neutral-800">
          {c.conditionName}
        </span>
        {metaParts.length ? (
          <span className="ml-1 text-neutral-600">· {metaParts.join(" · ")}</span>
        ) : null}
      </div>
      {confirming ? (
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
      } else if (result.error === "conflict") {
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

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          {error}
        </div>
      ) : null}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-300 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {pending ? t("saving") : t("save")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-200"
        >
          {t("cancel")}
        </button>
        {!isCreate ? (
          confirmingDelete ? (
            <div className="ml-auto flex items-center gap-1">
              <span className="text-[11px] text-neutral-600">
                {t("confirmDeleteCondition")}
              </span>
              <button
                type="button"
                onClick={doDelete}
                disabled={pending}
                className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
              >
                {t("yesDelete")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={pending}
                className="rounded border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50"
              >
                {t("cancel")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={pending}
              className="ml-auto rounded border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
            >
              {t("deleteConditionTitle")}
            </button>
          )
        ) : null}
      </div>
    </form>
  );
}
