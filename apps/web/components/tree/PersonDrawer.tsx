"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type {
  PartnerRelationshipType,
  TreePerson,
  TreeRelation,
} from "@/lib/tree/types";
import {
  partnerEdgeKey,
  type PartnerEdgeInfo,
  type TreeIndexes,
} from "@/lib/tree/indexes";
import { computeFamilyToHide } from "@/lib/tree/hide-family";
import { formatDateEuropean, yearOf } from "@/lib/date";
import {
  addRelation,
  bulkHidePersons,
  createLifeEvent,
  createPersonAndLink,
  deleteLifeEvent,
  deletePerson,
  deletePersonAvatar,
  removeRelation,
  setRelationEnded,
  updateLifeEvent,
  updateRelationDetails,
  uploadPersonAvatar,
  type LifeEventEdits,
  type LifeEventRow,
  type PersonEdits,
  type RelationDetailField,
  type RelationKind,
  type UpdatePersonResult,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import type { RelationDetails } from "@/lib/validation/schemas";
import { PersonPicker } from "./PersonPicker";
import { MedicalSection } from "./MedicalSection";
import DateInput from "./DateInput";
import {
  deathCircumstances,
  primaryBurialEvent,
  usePersonEvents,
  type DrawerLifeEvent,
  type PersonEvents,
} from "./usePersonEvents";
import { useT } from "@/lib/i18n/context";
import { compressImageForUpload } from "@/lib/image";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { Spinner } from "@/components/ui/Spinner";

export function PencilIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M11.5 2.5l2 2-8 8H3.5v-2l8-8z" />
      <path d="M10.5 3.5l2 2" />
    </svg>
  );
}

export function TrashIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M3 4h10" />
      <path d="M6 4V2.5h4V4" />
      <path d="M4.5 4l.5 9a1 1 0 001 1h4a1 1 0 001-1l.5-9" />
      <path d="M6.5 6.5v5M9.5 6.5v5" />
    </svg>
  );
}

export function PlusIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

// Two rings pulling apart — the relationship ended. Reads better at
// 12 px than a broken-heart glyph, which turns to mush.
function SplitRingsIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      className={className}
      aria-hidden
    >
      <circle cx="5" cy="8" r="3.2" />
      <circle cx="11" cy="8" r="3.2" />
      <path d="M8 2.5v2M8 11.5v2" />
    </svg>
  );
}

function UndoIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M3 8a5 5 0 1 0 1.6-3.7M3 3.2V6.5h3.3" />
    </svg>
  );
}

// Quiet secondary action under a relation row. Deliberately a real
// button — the previous dotted-underline text links read as spellcheck
// squiggles rather than as something you can press.
function RelationActionButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] font-medium text-neutral-600 shadow-sm transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="text-neutral-400">{icon}</span>
      {label}
    </button>
  );
}

export function SectionHeader({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
        {children}
      </h3>
      {action ?? null}
    </div>
  );
}

export interface PersonRelations {
  parents: TreePerson[];
  partners: TreePerson[];
  children: TreePerson[];
}

interface Props {
  treeId: string;
  person: TreePerson | null;
  relations: PersonRelations;
  allPersons: TreePerson[];
  // Tree graph indexes, passed through so the "Hide family" action can
  // compute the set of relatives to hide without rebuilding them.
  indexes: TreeIndexes;
  // True when the current viewer has owner or admin role. Controls
  // whether the edit form renders privacy controls (single-person
  // "Hide" checkbox + the "Hide family" button).
  canManagePrivacy: boolean;
  onFocus: (id: string) => void;
  onClose: () => void;
  onPatchPerson: (updated: TreePerson) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
  // Removes the given person ids from the local payload after a bulk
  // hide succeeds, so the tree updates without a full reload. FamilyTreeViewer
  // chooses between "filter out" (when showHidden is off) and "mark hidden"
  // (when the admin has it on) based on current state.
  onBulkHide: (personIds: string[]) => void;
}

export function PersonDrawer({
  treeId,
  person,
  relations,
  allPersons,
  indexes,
  canManagePrivacy,
  onFocus,
  onClose,
  onPatchPerson,
  onPatchRelations,
  onBulkHide,
}: Props) {
  const t = useT();
  const [editing, setEditing] = useState(false);

  // One events fetch per drawer open, shared by the Life events section
  // and the Death section's burial/cremation fields. Hoisted here so
  // toggling read ↔ edit doesn't refetch.
  const personEvents = usePersonEvents(person?.id ?? null);

  // Reset edit mode whenever the focused person changes.
  useEffect(() => {
    setEditing(false); // eslint-disable-line react-hooks/set-state-in-effect
  }, [person?.id]);

  // Close on Escape.
  useEffect(() => {
    if (!person) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [person, onClose]);

  // Lazy-load the fields omitted from the slim tree payload: notes, raw
  // birth / death strings. Fires once per distinct person.id when the
  // drawer opens on a person whose details haven't been fetched yet.
  // Patches the result into the parent's payload so later drawer opens
  // on the same person hit the cache.
  const personId = person?.id;
  const needsDetails = person !== null && person.notes === null;
  useEffect(() => {
    if (!personId || !needsDetails) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/persons/${personId}`, { cache: "no-store" });
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as {
          notes: string | null;
          birthDateRaw: string | null;
          deathDateRaw: string | null;
        };
        if (cancelled || !person || person.id !== personId) return;
        onPatchPerson({
          ...person,
          notes: body.notes ?? "",
          birthRaw: body.birthDateRaw ?? null,
          deathRaw: body.deathDateRaw ?? null,
        });
      } catch {
        // Network error — the Edit button stays disabled, avoiding the
        // risk of overwriting real notes with an empty string.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personId, needsDetails, person, onPatchPerson]);

  if (!person) return null;

  const genderLabel =
    person.gender === "M"
      ? t("genderMale")
      : person.gender === "V"
      ? t("genderFemale")
      : t("genderUnknown");

  return (
    <aside className="flex h-full w-[360px] shrink-0 flex-col border-l border-neutral-200 bg-white">
      <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold tracking-tight text-neutral-900">
            {person.name || t("unnamed")}
          </div>
          <div className="truncate text-xs text-neutral-500">
            {genderLabel}
            {person.nickname ? ` · "${person.nickname}"` : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* Edit lives in the header, not as a full-width slab at the
              bottom of the read view — down there it was both oversized
              and a whole timeline + medical section away from what you
              were reading. Hidden while editing; the form has its own
              Update/Cancel pair. */}
          {!editing ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              disabled={person.notes === null}
              className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 shadow-sm transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <PencilIcon className="h-3.5 w-3.5 text-neutral-400" />
              {t("edit")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-200"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {editing && person.notes !== null ? (
          <EditForm
            treeId={treeId}
            person={person}
            indexes={indexes}
            canManagePrivacy={canManagePrivacy}
            personEvents={personEvents}
            onCancel={() => setEditing(false)}
            onSaved={() => setEditing(false)}
            onPatchPerson={onPatchPerson}
            onBulkHide={onBulkHide}
          />
        ) : (
          <ReadView
            treeId={treeId}
            person={person}
            personEvents={personEvents}
          />
        )}
        <RelationsSection
          treeId={treeId}
          person={person}
          relations={relations}
          allPersons={allPersons}
          indexes={indexes}
          onFocus={onFocus}
          onPatchRelations={onPatchRelations}
        />
      </div>
    </aside>
  );
}

// Life-events timeline. The fetch itself lives in usePersonEvents, one
// level up, because the Death section's burial/cremation fields read
// the same rows.
function TimelineSection({
  treeId,
  personId,
  personEvents,
}: {
  treeId: string;
  personId: string;
  personEvents: PersonEvents;
}) {
  const t = useT();
  const { events, loading, loadedFor, refetch, applySaved, applyDeleted } =
    personEvents;
  // id of the row currently in edit mode, or "__new__" for the add form.
  const [editingId, setEditingId] = useState<string | null>(null);
  // id of the event currently being deleted (for inline spinner state).
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, startDeleteTransition] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Drop any open form when the drawer moves to another person.
  useEffect(() => {
    setEditingId(null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [personId]);

  const professionSuggestions = useMemo(
    () => [...new Set(events.map((e) => e.profession).filter((p): p is string => !!p))].sort(),
    [events]
  );

  if (loadedFor !== personId) return null;

  function handleSaved(row: LifeEventRow, replacingId: string | null) {
    applySaved(row, replacingId);
    setEditingId(null);
  }

  function handleDeleted(id: string) {
    applyDeleted(id);
    setEditingId(null);
  }

  function handleRowDelete(id: string) {
    setDeleteError(null);
    setDeletingId(id);
    startDeleteTransition(async () => {
      const result = await deleteLifeEvent(treeId, id);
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
              aria-label={t("addEvent")}
              title={t("addEvent")}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus:ring-2 focus:ring-neutral-200"
            >
              <PlusIcon className="h-3.5 w-3.5" />
            </button>
          ) : null
        }
      >
        {t("timelineSection")}
      </SectionHeader>

      {deleteError ? (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
          {deleteError}
        </div>
      ) : null}

      {events.length === 0 && editingId !== "__new__" ? (
        <button
          type="button"
          onClick={() => setEditingId("__new__")}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 px-3 py-4 text-xs text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {t("addEvent")}
        </button>
      ) : (
        <ol className="divide-y divide-neutral-100">
          {events.map((e) =>
            // Relation-linked rows (divorce, church wedding, banns,
            // marriage witness — visible since migration 0045) belong to
            // the couple, not to this person. They render read-only and
            // are edited from the Relations section instead.
            editingId === e.id && !e.relationId ? (
              <li key={e.id} className="py-2">
                <LifeEventForm
                  treeId={treeId}
                  personId={personId}
                  event={e}
                  professionSuggestions={professionSuggestions}
                  onCancel={() => setEditingId(null)}
                  onSaved={(row) => handleSaved(row, e.id)}
                  onDeleted={() => handleDeleted(e.id)}
                  onConflict={async () => {
                    await refetch();
                    setEditingId(null);
                  }}
                />
              </li>
            ) : (
              <TimelineRow
                key={e.id}
                event={e}
                readOnly={!!e.relationId}
                onEdit={() => setEditingId(e.id)}
                onDelete={() => handleRowDelete(e.id)}
                deleting={deletingId === e.id}
              />
            )
          )}
          {editingId === "__new__" ? (
            <li className="py-2">
              <LifeEventForm
                treeId={treeId}
                personId={personId}
                event={null}
                professionSuggestions={professionSuggestions}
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
    </section>
  );
}

function TimelineRow({
  event: e,
  readOnly,
  onEdit,
  onDelete,
  deleting,
}: {
  event: DrawerLifeEvent;
  // Relation-linked events are shown but not editable here.
  readOnly?: boolean;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex items-start gap-2 py-2 text-xs text-neutral-700">
      <span className="w-14 shrink-0 pt-1.5 text-right font-mono text-[11px] text-neutral-500">
        {timelineDateCell(e)}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <span className="font-medium text-neutral-800">
          {eventKindLabel(e.kind, t)}
        </span>
        {e.relationOtherPersonName ? (
          <span className="ml-1 text-neutral-600">
            {t("eventWithPartner", { name: e.relationOtherPersonName })}
          </span>
        ) : null}
        {e.isPrimary ? (
          <span className="ml-1 rounded bg-neutral-200 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
            {t("primaryBadge")}
          </span>
        ) : null}
        {timelineDetails(e) ? (
          <span className="ml-1 text-neutral-600">
            {timelineDetails(e)}
          </span>
        ) : null}
      </div>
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
            title={t("editEventTitle")}
            aria-label={t("editEventTitle")}
            className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
          >
            <PencilIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            title={t("deleteEventTitle")}
            aria-label={t("deleteEventTitle")}
            className="inline-flex h-7 w-7 items-center justify-center rounded text-neutral-400 hover:bg-red-50 hover:text-red-600 focus:outline-none focus:ring-2 focus:ring-red-100"
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </li>
  );
}

// Mirrors the event_kind enum (migrations 0023 + 0046) and the zod
// mirror in lib/validation/schemas.ts.
const LIFE_EVENT_KINDS: LifeEventEdits["kind"][] = [
  "baptism",
  "burial",
  "cremation",
  "profession",
  "residence",
  "marriage_banns",
  "church_wedding",
  "divorce",
  "witness_baptism",
  "marriage_witness",
  "stillborn",
  "death_circumstance",
  "alias",
  "origin",
  "other",
];

function emptyLifeEventEdits(): LifeEventEdits {
  return {
    kind: "other",
    eventDateRaw: "",
    eventDateEndRaw: "",
    placeText: "",
    profession: "",
    residence: "",
    area: "",
    houseNumber: "",
    specification: "",
    ageAtEvent: null,
    isPrimary: false,
    info: "",
  };
}

function eventToEdits(e: DrawerLifeEvent): LifeEventEdits {
  // The kind enum is mirrored client-side; if the server ever returns
  // something we don't know about, fall back to "other" so the form
  // doesn't refuse to render.
  const kind = (LIFE_EVENT_KINDS as string[]).includes(e.kind)
    ? (e.kind as LifeEventEdits["kind"])
    : "other";
  return {
    kind,
    eventDateRaw: e.eventDateRaw ?? "",
    eventDateEndRaw: e.eventDateEndRaw ?? "",
    // Prefer the resolved place name (when there's a real FK) so editing
    // can keep the link by leaving the input untouched.
    placeText: e.placeName ?? e.placeText ?? "",
    profession: e.profession ?? "",
    residence: e.residence ?? "",
    area: e.area ?? "",
    houseNumber: e.houseNumber ?? "",
    specification: e.specification ?? "",
    ageAtEvent: e.ageAtEvent ?? null,
    isPrimary: !!e.isPrimary,
    info: e.info ?? "",
  };
}

function LifeEventForm({
  treeId,
  personId,
  event,
  professionSuggestions = [],
  onCancel,
  onSaved,
  onDeleted,
  onConflict,
}: {
  treeId: string;
  personId: string;
  event: DrawerLifeEvent | null;
  // Job titles already recorded for this person, offered as a datalist.
  // People typically hold the same job across several profession rows,
  // and retyping it by hand is where inconsistent spellings come from.
  professionSuggestions?: string[];
  onCancel: () => void;
  onSaved: (row: LifeEventRow) => void;
  onDeleted: () => void;
  onConflict: () => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [form, setForm] = useState<LifeEventEdits>(
    event ? eventToEdits(event) : emptyLifeEventEdits()
  );
  const isCreate = event === null;

  function save() {
    setError(null);
    startTransition(async () => {
      if (isCreate) {
        const result = await createLifeEvent(treeId, personId, form);
        if (result.ok) {
          onSaved(result.event);
        } else {
          setError(result.message);
        }
        return;
      }
      const result = await updateLifeEvent(
        treeId,
        event!.id,
        event!.updatedAt ?? "",
        form
      );
      if (result.ok) {
        onSaved(result.event);
      } else if (result.error === "conflict") {
        setError(result.message);
        onConflict();
      } else {
        setError(result.message);
      }
    });
  }

  function doDelete() {
    if (isCreate || !event) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteLifeEvent(treeId, event.id);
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
      className="space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs"
    >
      <Field label={t("eventKindLabel")}>
        <select
          value={form.kind}
          onChange={(e) =>
            setForm({ ...form, kind: e.target.value as LifeEventEdits["kind"] })
          }
          className={inputCls}
        >
          {LIFE_EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {eventKindLabel(k, t)}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("eventDateStart")}>
          <input
            value={form.eventDateRaw}
            onChange={(e) => setForm({ ...form, eventDateRaw: e.target.value })}
            placeholder={t("datePlaceholder")}
            className={inputCls}
          />
        </Field>
        <Field label={t("eventDateEnd")}>
          <input
            value={form.eventDateEndRaw}
            onChange={(e) =>
              setForm({ ...form, eventDateEndRaw: e.target.value })
            }
            placeholder={t("datePlaceholder")}
            className={inputCls}
          />
        </Field>
      </div>
      <Field label={t("eventPlaceLabel")}>
        <input
          value={form.placeText}
          onChange={(e) => setForm({ ...form, placeText: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("eventProfessionLabel")}>
          <input
            value={form.profession}
            onChange={(e) => setForm({ ...form, profession: e.target.value })}
            list={professionSuggestions.length ? "profession-suggestions" : undefined}
            className={inputCls}
          />
          {professionSuggestions.length ? (
            <datalist id="profession-suggestions">
              {professionSuggestions.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          ) : null}
        </Field>
        <Field label={t("eventResidenceLabel")}>
          <input
            value={form.residence}
            onChange={(e) => setForm({ ...form, residence: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("eventAreaLabel")}>
          <input
            value={form.area}
            onChange={(e) => setForm({ ...form, area: e.target.value })}
            className={inputCls}
          />
        </Field>
        <Field label={t("eventHouseNumberLabel")}>
          <input
            value={form.houseNumber}
            onChange={(e) => setForm({ ...form, houseNumber: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>
      <Field label={t("eventSpecificationLabel")}>
        <input
          value={form.specification}
          onChange={(e) => setForm({ ...form, specification: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="grid grid-cols-2 gap-2 items-end">
        <Field label={t("eventAgeLabel")}>
          <input
            type="number"
            min={0}
            max={150}
            value={form.ageAtEvent ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              setForm({
                ...form,
                ageAtEvent: v === "" ? null : Number(v),
              });
            }}
            className={inputCls}
          />
        </Field>
        <label className="flex items-center gap-2 pb-1.5">
          <input
            type="checkbox"
            checked={form.isPrimary}
            onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })}
          />
          <span>{t("eventIsPrimaryLabel")}</span>
        </label>
      </div>
      <Field label={t("eventInfoLabel")}>
        <textarea
          value={form.info}
          onChange={(e) => setForm({ ...form, info: e.target.value })}
          rows={2}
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
          {pending ? t("updating") : t("update")}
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
                {t("confirmDeleteEvent")}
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
              {t("deleteEventTitle")}
            </button>
          )
        ) : null}
      </div>
    </form>
  );
}

function eventKindLabel(
  kind: string,
  t: ReturnType<typeof useT>
): string {
  switch (kind) {
    case "baptism": return t("eventBaptism");
    case "burial": return t("eventBurial");
    case "cremation": return t("eventCremation");
    case "profession": return t("eventProfession");
    case "residence": return t("eventResidence");
    case "marriage_banns": return t("eventMarriageBanns");
    case "church_wedding": return t("eventChurchWedding");
    case "divorce": return t("eventDivorce");
    case "witness_baptism": return t("eventWitnessBaptism");
    case "marriage_witness": return t("eventMarriageWitness");
    case "stillborn": return t("eventStillborn");
    case "death_circumstance": return t("eventDeathCircumstance");
    case "alias": return t("eventAlias");
    case "origin": return t("eventOrigin");
    default: return t("eventOther");
  }
}

// Year column content. Renders as a single year for point-in-time
// events and as "YYYY–YYYY" for ranges (DATUM_2 diverges from DATUM).
// Falls back to an em-dash when neither is known.
function timelineDateCell(e: DrawerLifeEvent): string {
  const y1 = yearOf(e.eventDate);
  const y2 = yearOf(e.eventDateEnd ?? null);
  if (y1 && y2 && y1 !== y2) return `${y1}–${y2}`;
  return y1 ?? y2 ?? "—";
}

// Free-text detail composed from the event's rich fields. Different
// event kinds lean on different fields, but rather than branching per
// kind we just concatenate what's there — matches how Haza itself
// renders these rows.
function timelineDetails(e: DrawerLifeEvent): string | null {
  const parts: string[] = [];
  if (e.profession) parts.push(e.profession);
  // Address: when both area (OMGEVING) and house number are present
  // combine them; otherwise use whichever is there.
  const address = [e.area, e.houseNumber].filter(Boolean).join(" ");
  if (address && address !== e.residence) parts.push(address);
  if (e.residence) parts.push(e.residence);
  const place = e.placeName ?? e.placeText;
  if (place && place !== e.residence) parts.push(place);
  if (e.specification) parts.push(e.specification);
  if (e.info) parts.push(e.info);
  return parts.length ? `· ${parts.join(" · ")}` : null;
}

function ReadView({
  treeId,
  person,
  personEvents,
}: {
  treeId: string;
  person: TreePerson;
  personEvents: PersonEvents;
}) {
  const t = useT();
  const events = personEvents.events;
  // Burial/cremation and manner-of-death both live in life_events, not
  // on the person row — they'd otherwise only be findable by scrolling
  // the timeline, which is exactly the complaint that started this.
  const burial = primaryBurialEvent(events);
  const circumstances = deathCircumstances(events);
  // Track the specific failing avatarPath instead of a boolean so a
  // new upload's path doesn't inherit the old broken state.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const imgBroken = !!person.avatarPath && brokenPath === person.avatarPath;
  const avatarUrl = imgBroken
    ? null
    : person.avatarUrl ?? avatarPublicUrl(person.avatarPath);

  function statusLabel(): string {
    if (person.alive === true) return t("statusLiving");
    const hasDeathEvidence = !!(person.death || person.deathRaw);
    if (person.alive === false && hasDeathEvidence) return t("statusDeceased");
    return t("statusUnknown");
  }

  return (
    <>
      {/* A record card, not a form. The old layout squeezed first /
          middle / last name into three columns of a 360 px panel under
          shouting uppercase labels, which is what made reading a person
          feel like reading a spreadsheet. Label left, value right, one
          line each. */}
      <div className="space-y-3 px-4 pt-4 pb-3">
        {avatarUrl ? (
          <div className="flex justify-center pb-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={avatarUrl}
              alt=""
              className="h-28 w-28 rounded-full object-cover ring-1 ring-neutral-200 shadow-sm"
              onError={() => setBrokenPath(person.avatarPath)}
            />
          </div>
        ) : null}
        {person.hidden ? (
          // Previously only discoverable by opening the edit form and
          // looking at a checkbox.
          <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
            {t("personHiddenBadge")}
          </div>
        ) : null}
        <dl className="overflow-hidden rounded-lg border border-neutral-200">
          <Row label={t("fullName")} value={person.name} />
          <Row label={t("firstName")} value={person.firstName} />
          <Row label={t("middleName")} value={person.middleName} />
          <Row label={t("surname")} value={person.surname} />
          <Row label={t("birth")} value={formatDateEuropean(person.birth) ?? ""} />
          <Row label={t("birthPlace")} value={person.birthPlace ?? ""} />
          <Row label={t("death")} value={formatDateEuropean(person.death) ?? ""} />
          <Row label={t("deathPlace")} value={person.deathPlace ?? ""} />
          {burial ? (
            <Row
              label={
                burial.kind === "cremation" ? t("crematedLabel") : t("buriedLabel")
              }
              value={burialSummary(burial)}
            />
          ) : null}
          {circumstances.length > 0 ? (
            <Row
              label={t("eventDeathCircumstance")}
              value={circumstances
                .map((e) => capitalizeFirst(e.specification ?? "") || t("eventDeathCircumstance"))
                .join(" · ")}
            />
          ) : null}
          <Row label={t("status")} value={statusLabel()} />
        </dl>
        {/* Notes are free text and can run to paragraphs — a truncating
            one-line row would hide most of it, so it gets its own block.
            `notes` is null until the detail fetch lands. */}
        {person.notes ? (
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              {t("notes")}
            </div>
            <div className="whitespace-pre-wrap rounded-lg border border-neutral-200 bg-neutral-50 p-2.5 text-sm text-neutral-800">
              {person.notes}
            </div>
          </div>
        ) : null}
        {person.isPlaceholder ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            {t("placeholderNotice")}
          </div>
        ) : null}
      </div>

      <div className="border-t border-neutral-100">
        <TimelineSection
          treeId={treeId}
          personId={person.id}
          personEvents={personEvents}
        />
      </div>

      <div className="border-t border-neutral-100">
        <MedicalSection treeId={treeId} personId={person.id} />
      </div>

    </>
  );
}

// One line of the record card. Empty values still render a dimmed dash
// rather than disappearing — in genealogy "we don't know" is itself
// information, and a silently missing row reads as "not a field here".
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-neutral-100 px-3 py-1.5 last:border-b-0">
      <dt className="shrink-0 text-xs text-neutral-500">{label}</dt>
      <dd
        className={`min-w-0 truncate text-right text-sm ${
          value ? "text-neutral-900" : "text-neutral-300"
        }`}
      >
        {value || "—"}
      </dd>
    </div>
  );
}

// The burial/cremation sub-form inside the Death section. Backed by a
// life_events row rather than person columns (a person can be buried,
// cremated, reburied, have ashes scattered — a pair of columns would
// model that badly), but presented as three ordinary fields so grandpa
// never has to know that.
interface BurialForm {
  kind: "" | "burial" | "cremation";
  dateRaw: string;
  place: string;
}

function burialFormFor(event: DrawerLifeEvent | null): BurialForm {
  if (!event) return { kind: "", dateRaw: "", place: "" };
  return {
    kind: event.kind === "cremation" ? "cremation" : "burial",
    dateRaw: event.eventDate ?? event.eventDateRaw ?? "",
    place: event.placeName ?? event.placeText ?? "",
  };
}

function EditForm({
  treeId,
  person,
  indexes,
  canManagePrivacy,
  personEvents,
  onCancel,
  onSaved,
  onPatchPerson,
  onBulkHide,
}: {
  treeId: string;
  person: TreePerson;
  indexes: TreeIndexes;
  canManagePrivacy: boolean;
  personEvents: PersonEvents;
  onCancel: () => void;
  onSaved: () => void;
  onPatchPerson: (updated: TreePerson) => void;
  onBulkHide: (personIds: string[]) => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // The drawer only mounts EditForm when person.notes !== null (see
  // PersonDrawer), so `notes` is safe to coerce here. Wrapped in
  // useMemo so the dirty-check memo below sees a stable dep reference
  // across renders (fresh object per render → re-runs on every render).
  // `hidden` is only present when the caller can manage privacy —
  // an editor's form has no way to flip it, and the server action
  // ignores a forged value regardless.
  const initial = useMemo<PersonEdits>(
    () => ({
      name: person.name,
      firstName: person.firstName,
      middleName: person.middleName,
      surname: person.surname,
      nickname: person.nickname,
      gender: person.gender,
      // Initialize from the decoded ISO date (person.birth) rather than
      // the raw form, so legacy Haza-packed integers never appear in the
      // edit UI. The state field name is kept for diff continuity — it
      // now holds a clean YYYY[-MM[-DD]] string.
      birthDateRaw: person.birth ?? "",
      deathDateRaw: person.death ?? "",
      birthPlace: person.birthPlace ?? "",
      deathPlace: person.deathPlace ?? "",
      alive: person.alive,
      notes: person.notes ?? "",
      isPlaceholder: person.isPlaceholder,
      ...(canManagePrivacy ? { hidden: !!person.hidden } : {}),
    }),
    [person, canManagePrivacy]
  );
  const [form, setForm] = useState<PersonEdits>(initial);
  // Shallow field-by-field compare — cheaper than JSON.stringify on every
  // keystroke (notes can be kilobytes). All PersonEdits fields are
  // primitives so === is sufficient.
  const dirty = useMemo(
    () =>
      form.name !== initial.name ||
      form.firstName !== initial.firstName ||
      form.middleName !== initial.middleName ||
      form.surname !== initial.surname ||
      form.nickname !== initial.nickname ||
      form.gender !== initial.gender ||
      form.birthDateRaw !== initial.birthDateRaw ||
      form.deathDateRaw !== initial.deathDateRaw ||
      form.birthPlace !== initial.birthPlace ||
      form.deathPlace !== initial.deathPlace ||
      form.alive !== initial.alive ||
      form.notes !== initial.notes ||
      form.isPlaceholder !== initial.isPlaceholder ||
      form.hidden !== initial.hidden,
    [form, initial]
  );

  // ── Burial / cremation ────────────────────────────────────────────
  //
  // Only rendered once the events fetch has landed. Acting on an
  // unloaded (empty) list would read "no burial on record" and delete
  // one that exists — so the fields stay hidden until `eventsReady`,
  // and the save path is additionally gated on `burialDirty`.
  const eventsReady = personEvents.loadedFor === person.id;
  const burialEvent = eventsReady ? primaryBurialEvent(personEvents.events) : null;
  const initialBurial = useMemo(() => burialFormFor(burialEvent), [burialEvent]);
  const [burial, setBurial] = useState<BurialForm>(initialBurial);
  // Re-seed once the fetch lands (or the person changes) — but never
  // over user input, hence the dirty guard.
  const burialDirty =
    burial.kind !== initialBurial.kind ||
    burial.dateRaw !== initialBurial.dateRaw ||
    burial.place !== initialBurial.place;
  const seededForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!eventsReady) return;
    const key = `${person.id}|${burialEvent?.id ?? "none"}`;
    if (seededForRef.current === key) return;
    seededForRef.current = key;
    setBurial(initialBurial);
  }, [eventsReady, person.id, burialEvent?.id, initialBurial]);

  // Writes the burial/cremation life_events row to match the sub-form.
  // Returns an error message, or null on success / nothing to do.
  async function saveBurial(): Promise<string | null> {
    if (!eventsReady || !burialDirty) return null;

    // Cleared: the user picked "—" over an existing row. Removing the
    // event is the only way to undo a mis-entry, and it is an explicit
    // action — the select had to be changed by hand.
    if (burial.kind === "") {
      if (!burialEvent) return null;
      const result = await deleteLifeEvent(treeId, burialEvent.id);
      if (!result.ok && result.error !== "not_found") return result.message;
      personEvents.applyDeleted(burialEvent.id);
      return null;
    }

    // Start from the existing row so fields this sub-form doesn't show
    // (age, notes, area…) survive the write.
    const base: LifeEventEdits = burialEvent
      ? eventToEdits(burialEvent)
      : emptyLifeEventEdits();
    const edits: LifeEventEdits = {
      ...base,
      kind: burial.kind,
      eventDateRaw: burial.dateRaw.trim(),
      placeText: burial.place.trim(),
    };

    if (!burialEvent) {
      const result = await createLifeEvent(treeId, person.id, edits);
      if (!result.ok) return result.message;
      personEvents.applySaved(result.event, null);
      return null;
    }
    const result = await updateLifeEvent(
      treeId,
      burialEvent.id,
      burialEvent.updatedAt ?? "",
      edits
    );
    if (!result.ok) {
      if (result.error === "conflict") await personEvents.refetch();
      return result.message;
    }
    personEvents.applySaved(result.event, burialEvent.id);
    return null;
  }

  // One Save button covers both the person columns and the
  // burial/cremation event. The person write goes first: if it fails
  // (conflict, permissions) we stop rather than half-apply.
  function save() {
    setError(null);
    startTransition(async () => {
      try {
        if (dirty) {
          // Route Handler (not Server Action) — avoids Next soft-refreshing
          // the /t/... layout after save, which caused Application errors.
          const res = await fetch(`/api/persons/${person.id}/update`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              treeId,
              expectedUpdatedAt: person.updatedAt,
              edits: form,
            }),
          });
          let result: UpdatePersonResult;
          try {
            result = (await res.json()) as UpdatePersonResult;
          } catch {
            setError(t("treeErrorBody"));
            return;
          }
          if (!result || typeof result !== "object" || !("ok" in result)) {
            setError(t("treeErrorBody"));
            return;
          }
          if (!result.ok) {
            setError(result.message || t("treeErrorBody"));
            return;
          }
          const deathRaw = form.deathDateRaw.trim() || null;
          const birthPlace = form.birthPlace.trim() || null;
          const deathPlace = form.deathPlace.trim() || null;
          // Patch local state immediately — no server round-trip needed.
          onPatchPerson({
            ...person,
            name: form.name.trim(),
            firstName: form.firstName.trim(),
            middleName: form.middleName.trim(),
            surname: form.surname.trim(),
            nickname: form.nickname.trim(),
            gender: form.gender,
            birthRaw: form.birthDateRaw.trim() || null,
            birth: parsableDate(form.birthDateRaw),
            birthPlace,
            deathRaw,
            death: parsableDate(form.deathDateRaw),
            deathPlace,
            alive: deathRaw ? false : form.alive,
            notes: form.notes,
            isPlaceholder: form.isPlaceholder,
            hidden: form.hidden ?? person.hidden ?? false,
            updatedAt: result.updatedAt || person.updatedAt || "",
          });
        }

        const burialError = await saveBurial();
        if (burialError) {
          setError(burialError);
          return;
        }
        onSaved();
      } catch {
        setError(t("treeErrorBody"));
      }
    });
  }

  return (
    <div className="text-sm">
      <div className="px-4 pt-4 pb-4">
        <AvatarUpload treeId={treeId} person={person} onPatchPerson={onPatchPerson} />
      </div>

      <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
        <SectionHeader>{t("nameSection")}</SectionHeader>
        <div className="space-y-3">
          <Field label={t("fullName")}>
            <input
              required={!form.isPlaceholder}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={inputCls}
            />
          </Field>
          <Field label={t("firstName")}>
            <input
              value={form.firstName}
              onChange={(e) => {
                const firstName = e.target.value;
                setForm({
                  ...form,
                  firstName,
                  name: [firstName, form.middleName, form.surname].filter(Boolean).join(" "),
                });
              }}
              className={inputCls}
            />
          </Field>
          {/* Tussenvoegsel is a short particle ("van", "de") — a narrow
              fixed column keeps the surname roomy. Wide enough that the
              long Dutch label doesn't collide with its neighbor. */}
          <div className="grid grid-cols-[7.5rem_1fr] gap-2">
            <Field label={t("middleName")}>
              <input
                value={form.middleName}
                onChange={(e) => {
                  const middleName = e.target.value;
                  setForm({
                    ...form,
                    middleName,
                    name: [form.firstName, middleName, form.surname].filter(Boolean).join(" "),
                  });
                }}
                className={inputCls}
              />
            </Field>
            <Field label={t("surname")}>
              <input
                value={form.surname}
                onChange={(e) => {
                  const surname = e.target.value;
                  setForm({
                    ...form,
                    surname,
                    name: [form.firstName, form.middleName, surname].filter(Boolean).join(" "),
                  });
                }}
                className={inputCls}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("nickname")}>
              <input
                value={form.nickname}
                onChange={(e) => setForm({ ...form, nickname: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t("genderLabel")}>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value as "M" | "V" | "X" })}
                className={inputCls}
              >
                <option value="M">{t("genderMaleOption")}</option>
                <option value="V">{t("genderFemaleOption")}</option>
                <option value="X">{t("genderUnknownOption")}</option>
              </select>
            </Field>
          </div>
        </div>
      </section>

      <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
        <SectionHeader>{t("birth")}</SectionHeader>
        <div className="space-y-3">
          <Field label={t("eventDateStart")}>
            <DateInput
              value={form.birthDateRaw}
              onChange={(iso) => setForm({ ...form, birthDateRaw: iso })}
              ariaLabel={t("birth")}
            />
          </Field>
          <Field label={t("eventPlaceLabel")}>
            <input
              value={form.birthPlace}
              onChange={(e) => setForm({ ...form, birthPlace: e.target.value })}
              className={inputCls}
            />
          </Field>
        </div>
      </section>

      <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
        <SectionHeader>{t("death")}</SectionHeader>
        <div className="space-y-3">
          <Field label={t("eventDateStart")}>
            <DateInput
              value={form.deathDateRaw}
              onChange={(iso) =>
                setForm({
                  ...form,
                  deathDateRaw: iso,
                  // A death date implies deceased — flip status immediately
                  // so the select matches what save will persist.
                  ...(iso.trim() ? { alive: false as const } : {}),
                })
              }
              ariaLabel={t("death")}
            />
          </Field>
          <Field label={t("eventPlaceLabel")}>
            <input
              value={form.deathPlace}
              onChange={(e) => setForm({ ...form, deathPlace: e.target.value })}
              className={inputCls}
            />
          </Field>
          <Field label={t("status")}>
            <select
              value={form.alive === null ? "" : form.alive ? "alive" : "deceased"}
              onChange={(e) => {
                const v = e.target.value;
                setForm({
                  ...form,
                  alive: v === "alive" ? true : v === "deceased" ? false : null,
                });
              }}
              className={inputCls}
            >
              <option value="">{t("statusUnknownOption")}</option>
              <option value="alive" disabled={Boolean(form.deathDateRaw.trim())}>
                {t("statusLivingOption")}
              </option>
              <option value="deceased">{t("statusDeceasedOption")}</option>
            </select>
          </Field>

          {/* Burial / cremation. Someone can die in a Rotterdam hospital
              and be buried in the village they came from — the death
              place alone can't express that. Hidden until the events
              fetch lands so an empty list is never mistaken for
              "nothing on record". */}
          {eventsReady ? (
            <>
              <Field label={t("burialKindLabel")}>
                <select
                  value={burial.kind}
                  onChange={(e) =>
                    setBurial({
                      ...burial,
                      kind: e.target.value as BurialForm["kind"],
                    })
                  }
                  className={inputCls}
                >
                  <option value="">—</option>
                  <option value="burial">{t("buriedLabel")}</option>
                  <option value="cremation">{t("crematedLabel")}</option>
                </select>
              </Field>
              {burial.kind ? (
                <>
                  <Field label={t("eventDateStart")}>
                    <DateInput
                      value={burial.dateRaw}
                      onChange={(iso) => setBurial({ ...burial, dateRaw: iso })}
                      ariaLabel={t("burialKindLabel")}
                    />
                  </Field>
                  <Field label={t("eventPlaceLabel")}>
                    <input
                      value={burial.place}
                      onChange={(e) =>
                        setBurial({ ...burial, place: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

      <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
        <SectionHeader>{t("notes")}</SectionHeader>
        <div className="space-y-3">
          <textarea
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            rows={4}
            aria-label={t("notes")}
            className={inputCls}
          />
          <label className="flex items-start gap-2 text-xs text-neutral-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.isPlaceholder}
              onChange={(e) => setForm({ ...form, isPlaceholder: e.target.checked })}
            />
            {t("placeholderCheckbox")}
          </label>
        </div>
      </section>

      {canManagePrivacy ? (
        <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
          <SectionHeader>{t("privacySection")}</SectionHeader>
          <div className="space-y-3">
            <label className="flex items-start gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-2.5 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={!!form.hidden}
                onChange={(e) => setForm({ ...form, hidden: e.target.checked })}
              />
              <span>
                <span className="font-medium">{t("hidePersonCheckbox")}</span>
                <br />
                <span className="text-neutral-500">{t("hidePersonHelp")}</span>
              </span>
            </label>
            <HideFamilySection
              treeId={treeId}
              person={person}
              indexes={indexes}
              onBulkHide={onBulkHide}
            />
          </div>
        </section>
      ) : null}

      <div className="border-t border-neutral-100">
        <TimelineSection
          treeId={treeId}
          personId={person.id}
          personEvents={personEvents}
        />
      </div>

      <div className="border-t border-neutral-100">
        <MedicalSection treeId={treeId} personId={person.id} />
      </div>

      <div className="space-y-3 border-t border-neutral-100 px-4 py-4">
        {error ? (
          <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
            {error}
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={save}
            disabled={(!dirty && !burialDirty) || pending}
            className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-300 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-neutral-300"
          >
            {pending && <Spinner size="xs" tone="white" label={t("updating")} />}
            {pending ? t("updating") : t("update")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-200"
          >
            {t("cancel")}
          </button>
        </div>
      </div>

      <div className="border-t border-neutral-100 px-4 py-4">
        <div className="rounded-md border border-red-200 bg-red-50/60 p-3">
          <DeletePersonButton
            treeId={treeId}
            personId={person.id}
            personName={person.name}
          />
        </div>
        <div className="pt-3 text-right text-[10px] text-neutral-400">
          {person.updatedAt
            ? t("updatedAt", {
                datetime: String(person.updatedAt).slice(0, 19).replace("T", " "),
              })
            : null}
        </div>
      </div>
    </div>
  );
}

function AvatarUpload({
  treeId,
  person,
  onPatchPerson,
}: {
  treeId: string;
  person: TreePerson;
  onPatchPerson: (updated: TreePerson) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Track the specific failing avatarPath instead of a boolean so new
  // uploads don't inherit the previous broken state.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const imgBroken = !!person.avatarPath && brokenPath === person.avatarPath;
  const avatarUrl = imgBroken
    ? null
    : person.avatarUrl ?? avatarPublicUrl(person.avatarPath);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBrokenPath(null);
    e.target.value = "";
    startTransition(async () => {
      // Resize + re-encode as WebP on the client. A 5 MB phone photo
      // typically becomes 100-300 KB, dropping upload time 10-50×.
      // If compression fails for any reason we upload the original.
      let body: Blob = file;
      let bodyName = file.name;
      let bodyType = file.type;
      try {
        const compressed = await compressImageForUpload(file);
        body = compressed;
        bodyType = compressed.type || "image/webp";
        bodyName = file.name.replace(/\.[^.]+$/, "") + ".webp";
      } catch {
        // Leave body as-is.
      }
      const fd = new FormData();
      fd.append("file", new File([body], bodyName, { type: bodyType }));
      const result = await uploadPersonAvatar(treeId, person.id, fd);
      if (result.ok) {
        onPatchPerson({
          ...person,
          avatarPath: result.avatarPath,
          avatarUrl: avatarPublicUrl(result.avatarPath),
        });
      } else {
        setError(result.message);
      }
    });
  }

  function handleRemove() {
    if (!person.avatarPath) return;
    setError(null);
    startTransition(async () => {
      const result = await deletePersonAvatar(treeId, person.id, person.avatarPath!);
      if (result.ok) {
        onPatchPerson({ ...person, avatarPath: null, avatarUrl: null });
        setBrokenPath(null);
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <div className="flex flex-col items-center gap-2 pb-2">
      <div className="h-20 w-20 rounded-full overflow-hidden bg-neutral-100 flex items-center justify-center border border-neutral-200">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setBrokenPath(person.avatarPath)}
          />
        ) : (
          <span className="text-2xl font-medium text-neutral-400">
            {person.name?.[0]?.toUpperCase() ?? "?"}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={pending}
          className="text-xs text-neutral-600 underline hover:text-neutral-900 disabled:cursor-not-allowed"
        >
          {pending ? "Uploading…" : avatarUrl ? "Change photo" : "Add photo"}
        </button>
        {person.avatarPath && !pending ? (
          <button
            type="button"
            onClick={handleRemove}
            className="text-xs text-red-500 underline hover:text-red-700"
          >
            Remove
          </button>
        ) : null}
      </div>
      {/* style={{ display: 'none' }} is more reliable than className="hidden" across all CSS contexts */}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFile}
        style={{ display: "none" }}
      />
      {error ? <div className="text-xs text-red-700">{error}</div> : null}
    </div>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      {children}
    </label>
  );
}

// Admin/owner-only action that hides a person and everyone on their
// side of the tree (ancestors + siblings + their families). Shows a
// preview list before committing because the set is computed by BFS
// and can sweep in more people than the admin expects — cousin
// marriages / pedigree collapse can reach back into our bloodline.
function HideFamilySection({
  treeId,
  person,
  indexes,
  onBulkHide,
}: {
  treeId: string;
  person: TreePerson;
  indexes: TreeIndexes;
  onBulkHide: (personIds: string[]) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Recompute only when the modal is open or the anchor changes —
  // computing once up-front on every drawer render would burn cycles
  // for admins who never click the button.
  const family = useMemo(() => {
    if (!open) return [];
    const ids = computeFamilyToHide(indexes, person.id);
    // Skip already-hidden persons — no-op writes, and confusing in
    // the preview count.
    return ids.filter((id) => !indexes.personById.get(id)?.hidden);
  }, [open, indexes, person.id]);

  const familyCount = family.length;
  const previewLimit = 30;

  function runHide() {
    setError(null);
    startTransition(async () => {
      const result = await bulkHidePersons(treeId, family);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onBulkHide(family);
      setOpen(false);
    });
  }

  return (
    <div className="rounded border border-neutral-200 bg-neutral-50 p-2 text-xs">
      <div className="font-medium">{t("hideFamilyTitle")}</div>
      <div className="mt-1 text-neutral-500">{t("hideFamilyHelp")}</div>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="mt-2 rounded border border-neutral-300 bg-white px-3 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-100"
      >
        {t("hideFamilyButton")}
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4">
          <div className="w-full max-w-md rounded bg-white p-4 text-sm shadow-xl">
            <div className="mb-2 text-base font-semibold">
              {t("hideFamilyModalTitle")}
            </div>
            {familyCount === 0 ? (
              <div className="text-neutral-600">{t("hideFamilyEmpty")}</div>
            ) : (
              <>
                <div className="mb-2 text-neutral-700">
                  {t("hideFamilyConfirm", { count: familyCount })}
                </div>
                <ul className="mb-3 max-h-56 overflow-y-auto rounded border border-neutral-200 bg-neutral-50 p-2 text-xs">
                  {family.slice(0, previewLimit).map((id) => {
                    const p = indexes.personById.get(id);
                    return (
                      <li key={id} className="truncate py-0.5">
                        {p?.name?.trim() || t("unnamed")}
                      </li>
                    );
                  })}
                  {familyCount > previewLimit ? (
                    <li className="py-0.5 italic text-neutral-500">
                      {t("hideFamilyAndMore", { count: familyCount - previewLimit })}
                    </li>
                  ) : null}
                </ul>
              </>
            )}
            {error ? (
              <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                {error}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={pending}
                className="rounded border border-neutral-300 px-3 py-1 text-xs"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                onClick={runHide}
                disabled={pending || familyCount === 0}
                className="rounded bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {pending
                  ? t("working")
                  : t("hideFamilyConfirmButton", { count: familyCount })}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DeletePersonButton({
  treeId,
  personId,
  personName,
}: {
  treeId: string;
  personId: string;
  personName: string;
}) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirmInputRef = useRef<HTMLInputElement>(null);

  // The deletion is permanent (save for the deletion_audit trash bin),
  // so we gate the button on a name-typing challenge. The comparison
  // is case-insensitive + whitespace-trimmed so capitalization and
  // incidental spacing don't trip the admin up. Unnamed placeholders
  // fall back to the localized "(unnamed)" string.
  const requiredName = (personName || t("unnamed")).trim();
  const namesMatch =
    requiredName.length > 0 &&
    typed.trim().toLowerCase() === requiredName.toLowerCase();

  // Focus the input when the dialog opens, and wire Escape to close
  // it (while a request is in flight we ignore Escape — cancelling
  // mid-delete would leave the UI out of sync). The typed/error
  // resets happen synchronously in the open/close click handlers,
  // not here, so we don't setState inside an effect.
  useEffect(() => {
    if (!confirming) return;
    const id = window.setTimeout(() => confirmInputRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) setConfirming(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [confirming, pending]);

  function doDelete() {
    if (!namesMatch || pending) return;
    startTransition(async () => {
      setError(null);
      const result = await deletePerson(treeId, personId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // Jump back to the tree default (first/most-connected person)
      // — the route redirects automatically if we push /t/{treeId}/tree-v6.
      router.push(`/t/${treeId}/tree-v6`);
      router.refresh();
    });
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setTyped("");
          setError(null);
          setConfirming(true);
        }}
        className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-200"
      >
        {t("deleteThisPerson")}
      </button>

      {confirming ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-person-title"
        >
          <div className="w-full max-w-md rounded bg-white p-4 text-sm shadow-xl">
            <div
              id="delete-person-title"
              className="mb-2 flex items-center gap-2 text-base font-semibold text-red-700"
            >
              <span aria-hidden>⚠</span>
              {t("permanentlyDelete", { name: requiredName })}
            </div>
            <div className="mb-3 whitespace-pre-line text-neutral-700">
              {t("deleteWarning")}
            </div>
            <label className="block text-xs font-medium text-neutral-700">
              {t("typeNameToConfirm", { name: requiredName })}
              <input
                ref={confirmInputRef}
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && namesMatch && !pending) {
                    e.preventDefault();
                    doDelete();
                  }
                }}
                disabled={pending}
                className={[
                  "mt-1 w-full rounded border px-2 py-1.5 text-sm font-normal outline-none",
                  namesMatch
                    ? "border-red-400 bg-red-50 focus:border-red-500"
                    : "border-neutral-300 bg-white focus:border-neutral-600",
                ].join(" ")}
                placeholder={requiredName}
              />
            </label>
            {error ? (
              <div className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                {error}
              </div>
            ) : null}
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={pending}
                className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                onClick={doDelete}
                disabled={!namesMatch || pending}
                className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300 flex items-center gap-1"
              >
                {pending && <Spinner size="xs" tone="white" label={t("deleting")} />}
                {pending ? t("deleting") : t("yesDelete")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface SecondParentPrompt {
  childId: string;
  childName: string;
  candidates: TreePerson[];
  // True for the "create new child" flow, where onFocus was deliberately
  // withheld until this prompt resolves. False for "link existing
  // child", where we're already viewing the anchor's drawer and there's
  // nowhere to jump to.
  focusOnResolve: boolean;
}

function RelationsSection({
  treeId,
  person,
  relations,
  allPersons,
  indexes,
  onFocus,
  onPatchRelations,
}: {
  treeId: string;
  person: TreePerson;
  relations: PersonRelations;
  allPersons: TreePerson[];
  indexes: TreeIndexes;
  onFocus: (id: string) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
}) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [secondParentPrompt, setSecondParentPrompt] = useState<SecondParentPrompt | null>(null);

  // Collect the ids we must NOT offer in any picker: the person
  // themselves + already-related people (by kind). Cuts confusion and
  // prevents a lot of server round-trips to the dupe check.
  const alreadyRelatedIds = new Set<string>([
    person.id,
    ...relations.parents.map((p) => p.id),
    ...relations.partners.map((p) => p.id),
    ...relations.children.map((p) => p.id),
  ]);

  // Partners of `person` who aren't already a parent of `childId` — the
  // candidates offered by the "is {name} also a parent?" prompt.
  function candidatePartnersFor(childId: string): TreePerson[] {
    const existingParentIds = new Set(indexes.parentsOf.get(childId) ?? []);
    return relations.partners.filter((p) => !existingParentIds.has(p.id));
  }

  function resolveSecondParent(partnerId: string | null) {
    const prompt = secondParentPrompt;
    if (!prompt) return;
    setSecondParentPrompt(null);
    const finish = () => {
      if (prompt.focusOnResolve) onFocus(prompt.childId);
    };
    if (!partnerId) {
      finish();
      return;
    }
    startTransition(async () => {
      const result = await addRelation(treeId, prompt.childId, partnerId, "parent_child");
      if (result.ok) {
        onPatchRelations([[prompt.childId, partnerId, 3, null, null, null, null, null]], []);
      } else {
        setError(result.message);
      }
      finish();
    });
  }

  function handleAdd(otherId: string, kind: RelationKind) {
    setError(null);
    startTransition(async () => {
      const result = await addRelation(treeId, person.id, otherId, kind);
      if (!result.ok) { setError(result.message); return; }
      // partner is symmetric — canonicalize the same way the server does.
      let p1 = person.id, p2 = otherId;
      if (kind === "partner" && p1 > p2) [p1, p2] = [p2, p1];
      // Null marriage date/place/endDate on locally-added relations — the
      // next payload refresh will fill them in if the user edits them via
      // the drawer, or leave them null for now.
      onPatchRelations([[p1, p2, kindCode(kind), null, null, null, null, null]], []);
    });
  }

  function handleAddParent(otherId: string) {
    startTransition(async () => {
      setError(null);
      const result = await addRelation(treeId, person.id, otherId, "parent_child");
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations([[person.id, otherId, 3, null, null, null, null, null]], []);
    });
  }

  function handleAddChild(otherId: string) {
    startTransition(async () => {
      setError(null);
      const result = await addRelation(treeId, otherId, person.id, "parent_child");
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations([[otherId, person.id, 3, null, null, null, null, null]], []);
      const candidates = candidatePartnersFor(otherId);
      if (candidates.length > 0) {
        const child = allPersons.find((p) => p.id === otherId);
        setSecondParentPrompt({
          childId: otherId,
          childName: child?.name || t("unnamed"),
          candidates,
          focusOnResolve: false,
        });
      }
    });
  }

  function handleCreate(
    role: "parent" | "partner" | "child",
    name: string,
    gender: "M" | "V" | "X"
  ) {
    startTransition(async () => {
      setError(null);
      const result = await createPersonAndLink(treeId, person.id, role, { name, gender });
      if (!result.ok) { setError(result.message); return; }
      // The new person isn't in localPayload yet — refresh to get it.
      router.refresh();
      if (role === "child" && relations.partners.length > 0) {
        // Brand-new person has no other parents yet — every partner of
        // `person` is a candidate. Delay the focus jump until the
        // prompt resolves so grandpa sees the question before the
        // drawer switches to the new child.
        setSecondParentPrompt({
          childId: result.newPersonId,
          childName: name,
          candidates: relations.partners,
          focusOnResolve: true,
        });
        return;
      }
      onFocus(result.newPersonId);
    });
  }

  function handleRemove(otherId: string, kind: RelationKind, role: "parent" | "child" | "partner") {
    startTransition(async () => {
      setError(null);
      let p1 = person.id;
      let p2 = otherId;
      if (kind === "parent_child" && role === "child") { p1 = otherId; p2 = person.id; }
      if ((kind === "partner" || kind === "lives_with") && p1 > p2) [p1, p2] = [p2, p1];
      const result = await removeRelation(treeId, p1, p2, kind);
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations([], [[p1, p2, kindCode(kind), null, null, null, null, null]]);
    });
  }

  function handleSetEnded(
    partnerId: string,
    ended: boolean,
    endDateRaw?: string,
    endPlace?: string
  ) {
    setError(null);
    let p1 = person.id, p2 = partnerId;
    if (p1 > p2) [p1, p2] = [p2, p1];
    const marriage = indexes.partnerMarriage.get(partnerEdgeKey(person.id, partnerId)) ?? null;
    startTransition(async () => {
      const result = await setRelationEnded(
        treeId,
        person.id,
        partnerId,
        ended,
        endDateRaw,
        endPlace
      );
      if (!result.ok) { setError(result.message); return; }
      // Optimistic patch: preserve the marriage date/place and type
      // slots so that info doesn't flicker while the next refetch
      // confirms it.
      onPatchRelations(
        [[
          p1,
          p2,
          1,
          marriage?.date ?? null,
          marriage?.place ?? null,
          ended ? endDateRaw ?? "" : null,
          ended ? endPlace?.trim() || null : null,
          marriage?.relationshipType ?? null,
        ]],
        [[p1, p2, 1, null, null, null, null, null]]
      );
    });
  }

  // The full relation editor — type, marriage date/place, and the
  // ending — as opposed to the two-click "mark as divorced" shortcut.
  function handleUpdateDetails(
    partnerId: string,
    details: RelationDetails,
    dirtyFields: RelationDetailField[]
  ) {
    setError(null);
    let p1 = person.id, p2 = partnerId;
    if (p1 > p2) [p1, p2] = [p2, p1];
    startTransition(async () => {
      const result = await updateRelationDetails(
        treeId,
        person.id,
        partnerId,
        details,
        dirtyFields
      );
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations(
        [[
          p1,
          p2,
          1,
          parsableDate(details.marriageDateRaw),
          details.marriagePlace.trim() || null,
          details.ended ? parsableDate(details.endDateRaw) ?? "" : null,
          details.ended ? details.endPlace.trim() || null : null,
          details.relationshipType,
        ]],
        [[p1, p2, 1, null, null, null, null, null]]
      );
    });
  }

  return (
    <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
      <SectionHeader
        action={
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              setError(null);
            }}
            className="text-xs font-medium text-neutral-600 hover:text-neutral-900"
          >
            {editing ? t("done") : t("edit")}
          </button>
        }
      >
        {t("relationsSection")}
      </SectionHeader>

      {error ? (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      <RelationList
        title={t("parentsLabel")}
        people={relations.parents}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "parent_child", "parent") : null}
        disabled={pending}
      />
      <div className="mt-2">
        <PersonPicker
          persons={allPersons}
          excludeIds={alreadyRelatedIds}
          onPick={handleAddParent}
          onCreate={(name, gender) => handleCreate("parent", name, gender)}
          placeholder={t("addParent")}
          disabled={pending}
        />
      </div>

      <div className="mt-4" />
      <RelationList
        title={t("partnersLabel")}
        people={relations.partners}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "partner", "partner") : null}
        disabled={pending}
        marriageByPartnerId={(partnerId) =>
          indexes.partnerMarriage.get(partnerEdgeKey(person.id, partnerId)) ?? null
        }
        onMarkEnded={handleSetEnded}
        onUpdateDetails={handleUpdateDetails}
        markPending={pending}
      />
      <div className="mt-2">
        <PersonPicker
          persons={allPersons}
          excludeIds={alreadyRelatedIds}
          onPick={(id) => handleAdd(id, "partner")}
          onCreate={(name, gender) => handleCreate("partner", name, gender)}
          placeholder={t("addPartner")}
          disabled={pending}
        />
      </div>

      <div className="mt-4" />
      <RelationList
        title={t("childrenLabel", { count: relations.children.length })}
        people={relations.children}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "parent_child", "child") : null}
        disabled={pending}
      />
      <div className="mt-2">
        <PersonPicker
          persons={allPersons}
          excludeIds={alreadyRelatedIds}
          onPick={handleAddChild}
          onCreate={(name, gender) => handleCreate("child", name, gender)}
          placeholder={t("addChild")}
          disabled={pending}
        />
      </div>

      {secondParentPrompt ? (
        <SecondParentPromptModal
          prompt={secondParentPrompt}
          pending={pending}
          onPick={resolveSecondParent}
        />
      ) : null}
    </section>
  );
}

function SecondParentPromptModal({
  prompt,
  pending,
  onPick,
}: {
  prompt: SecondParentPrompt;
  pending: boolean;
  onPick: (partnerId: string | null) => void;
}) {
  const t = useT();
  const single = prompt.candidates.length === 1 ? prompt.candidates[0] : null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="second-parent-title"
    >
      <div className="w-full max-w-md rounded bg-white p-4 shadow-xl">
        <div id="second-parent-title" className="mb-3 text-base font-semibold text-neutral-900">
          {single
            ? t("secondParentQuestion", { name: single.name || t("unnamed"), child: prompt.childName })
            : t("secondParentPick", { child: prompt.childName })}
        </div>
        {single ? (
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onPick(null)}
              disabled={pending}
              className="rounded border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
            >
              {t("no")}
            </button>
            <button
              type="button"
              onClick={() => onPick(single.id)}
              disabled={pending}
              className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed"
            >
              {t("yes")}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {prompt.candidates.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onPick(c.id)}
                disabled={pending}
                className="block w-full rounded border border-neutral-300 bg-white px-4 py-2 text-left text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed"
              >
                {c.name || t("unnamed")}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onPick(null)}
              disabled={pending}
              className="block w-full rounded border border-neutral-300 bg-white px-4 py-2 text-left text-sm text-neutral-600 hover:bg-neutral-50 disabled:cursor-not-allowed"
            >
              {t("noneOfThese")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Every relationship type the drawer can set, in the order the select
// offers them. Mirrors the partner_relationship_type enum (0043).
const RELATIONSHIP_TYPES: PartnerRelationshipType[] = [
  "married",
  "church_married",
  "betrothed",
  "partnership",
  "living_together",
  "lat",
  "extramarital",
  "other",
];

function relationshipTypeLabel(
  type: PartnerRelationshipType,
  t: ReturnType<typeof useT>
): string {
  switch (type) {
    case "married": return t("relTypeMarried");
    case "church_married": return t("relTypeChurchMarried");
    case "betrothed": return t("relTypeBetrothed");
    case "partnership": return t("relTypePartnership");
    case "living_together": return t("relTypeLivingTogether");
    case "lat": return t("relTypeLat");
    case "extramarital": return t("relTypeExtramarital");
    default: return t("relTypeOther");
  }
}

// Short prefix shown inline next to a partner's name, the way a
// genealogy chart abbreviates it: "tr. 1948", "otr. 1947", "samenw.".
// A relation with no recorded type keeps the historical "tr."/"m."
// reading, which is what the marriage date on it implies.
function relationshipTypeAbbr(
  type: PartnerRelationshipType | null,
  t: ReturnType<typeof useT>
): string {
  switch (type) {
    case "church_married": return t("relAbbrChurchMarried");
    case "betrothed": return t("relAbbrBetrothed");
    case "partnership": return t("relAbbrPartnership");
    case "living_together": return t("relAbbrLivingTogether");
    case "lat": return t("relAbbrLat");
    case "extramarital": return t("relAbbrExtramarital");
    case "other": return t("relAbbrPartnership");
    default: return t("marriedAbbr");
  }
}

// Only a marriage can be "divorced". Everything else just ended.
function isMarriageType(type: PartnerRelationshipType | null): boolean {
  return type === null || type === "married" || type === "church_married";
}

// lives_with (DB relation kind 9) stores its type in `kind`, and both
// server actions filter on kind='partner' — so an edit from here would
// match zero rows. Key off the kind, NOT off relationshipType: a real
// partner row can legitimately be typed "living_together" (HZB
// RELATIE=9) and those must stay editable.
function isReadOnlyRelation(info: PartnerEdgeInfo | null): boolean {
  return info?.isLivesWithKind === true;
}

function RelationList({
  title,
  people,
  onFocus,
  onRemove,
  disabled,
  marriageByPartnerId,
  onMarkEnded,
  onUpdateDetails,
  markPending,
}: {
  title: string;
  people: TreePerson[];
  onFocus: (id: string) => void;
  onRemove: ((id: string) => void) | null;
  disabled?: boolean;
  // Only set for the partners list. Given a partner id, returns the
  // partner edge metadata (type/date/place/ended) between the focused
  // person and that partner, or null. A function (not a Map) so the
  // partners list doesn't need to know about edge-key internals.
  marriageByPartnerId?: (id: string) => PartnerEdgeInfo | null;
  // Only set for the partners list — marks/unmarks a relation as ended
  // (divorce/separation). Always available, independent of `onRemove`'s
  // Edit-mode gate, since it's non-destructive.
  onMarkEnded?: (
    partnerId: string,
    ended: boolean,
    endDateRaw?: string,
    endPlace?: string
  ) => void;
  // The full editor behind "Relatie bewerken…".
  onUpdateDetails?: (
    partnerId: string,
    details: RelationDetails,
    dirty: RelationDetailField[]
  ) => void;
  markPending?: boolean;
}) {
  const t = useT();
  const [openMarkId, setOpenMarkId] = useState<string | null>(null);
  const [markDate, setMarkDate] = useState("");
  const [markPlace, setMarkPlace] = useState("");
  const [openEditId, setOpenEditId] = useState<string | null>(null);

  function closeForms() {
    setOpenMarkId(null);
    setOpenEditId(null);
    setMarkDate("");
    setMarkPlace("");
  }

  return (
    <div>
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
        {title}
      </div>
      {people.length === 0 ? (
        <div className="text-xs text-neutral-400">{t("noRelations")}</div>
      ) : (
        <ul className="space-y-1">
          {people.map((p) => {
            const marriage = marriageByPartnerId?.(p.id) ?? null;
            const type = marriage?.relationshipType ?? null;
            const marriageDate = marriage ? formatDateEuropean(marriage.date) : null;
            const marriagePlace = marriage?.place ?? null;
            const endedDate = marriage?.isEnded
              ? formatDateEuropean(marriage.endDate) ?? yearOf(marriage.endDate)
              : null;
            const endedAbbr = isMarriageType(type)
              ? t("divorcedAbbr")
              : t("endedAbbr");
            const readOnlyType = isReadOnlyRelation(marriage);
            const isMarking = openMarkId === p.id;
            const isEditing = openEditId === p.id;
            // A typed relation is worth showing even with no date, so
            // the reader can tell "samenw." from "tr.".
            const showTypeLine = !!(marriageDate || marriagePlace || type);
            return (
            <li
              key={p.id}
              className="rounded-md border border-neutral-200 px-2 py-1 text-sm hover:bg-neutral-50"
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onFocus(p.id)}
                  className="flex-1 truncate text-left"
                >
                  <span>{p.name || t("unnamed")}</span>
                  {yearOf(p.birth) ? (
                    <span className="ml-2 text-xs text-neutral-500">{yearOf(p.birth)}</span>
                  ) : null}
                  {showTypeLine ? (
                    <span className="ml-2 text-xs text-neutral-500">
                      {relationshipTypeAbbr(type, t)}
                      {marriageDate ? ` ${marriageDate}` : null}
                      {marriagePlace ? ` · ${marriagePlace}` : null}
                    </span>
                  ) : null}
                  {marriage?.isEnded ? (
                    <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600">
                      {endedDate ? `${endedAbbr} ${endedDate}` : endedAbbr}
                      {marriage.endPlace ? ` · ${marriage.endPlace}` : null}
                    </span>
                  ) : null}
                </button>
                {onRemove ? (
                  <button
                    type="button"
                    onClick={() => onRemove(p.id)}
                    disabled={disabled}
                    aria-label={`Remove ${p.name}`}
                    className="ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-red-50 hover:text-red-600 focus:outline-none focus:ring-2 focus:ring-red-100 disabled:cursor-not-allowed"
                  >
                    {disabled ? <Spinner size="xs" tone="red" /> : <CloseIcon className="h-3.5 w-3.5" />}
                  </button>
                ) : null}
              </div>

              {isEditing && onUpdateDetails ? (
                <RelationDetailsForm
                  initial={marriage}
                  pending={!!markPending}
                  onCancel={closeForms}
                  onSave={(details, dirtyFields) => {
                    closeForms();
                    onUpdateDetails(p.id, details, dirtyFields);
                  }}
                />
              ) : isMarking && onMarkEnded ? (
                // The two-click shortcut: mark ended, optionally with a
                // date and a place, both blank-able. Same panel styling
                // as RelationDetailsForm so the two editors read as one
                // family of controls rather than two half-finished ones.
                <div className="mt-1.5 space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-2.5 text-xs">
                  <Field label={t("divorceDateOptional")}>
                    <DateInput
                      value={markDate}
                      onChange={setMarkDate}
                      ariaLabel={t("divorceDateOptional")}
                    />
                  </Field>
                  <Field label={t("divorcePlaceOptional")}>
                    <input
                      type="text"
                      value={markPlace}
                      onChange={(e) => setMarkPlace(e.target.value)}
                      disabled={markPending}
                      className={inputCls}
                    />
                  </Field>
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        const date = markDate.trim();
                        const place = markPlace.trim();
                        closeForms();
                        onMarkEnded(p.id, true, date || undefined, place || undefined);
                      }}
                      disabled={markPending}
                      className="rounded bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
                    >
                      {t("save")}
                    </button>
                    <button
                      type="button"
                      onClick={closeForms}
                      disabled={markPending}
                      className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
                    >
                      {t("cancel")}
                    </button>
                  </div>
                </div>
              ) : onMarkEnded ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {onUpdateDetails && !readOnlyType ? (
                    <RelationActionButton
                      icon={<PencilIcon className="h-3 w-3" />}
                      label={t("editRelation")}
                      disabled={markPending}
                      onClick={() => {
                        closeForms();
                        setOpenEditId(p.id);
                      }}
                    />
                  ) : null}
                  {readOnlyType ? null : (
                    <RelationActionButton
                      icon={
                        marriage?.isEnded ? (
                          <UndoIcon className="h-3 w-3" />
                        ) : (
                          <SplitRingsIcon className="h-3 w-3" />
                        )
                      }
                      label={
                        marriage?.isEnded ? t("undoDivorced") : t("markDivorced")
                      }
                      disabled={markPending}
                      onClick={() => {
                        if (marriage?.isEnded) {
                          onMarkEnded(p.id, false);
                          return;
                        }
                        closeForms();
                        setOpenMarkId(p.id);
                      }}
                    />
                  )}
                </div>
              ) : null}
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Inline editor for a single partner edge. Every field tracks whether
// the user touched it, and only touched fields are sent — see
// updateRelationDetails for why that matters (imported rows store
// Haza-packed date integers that the form displays as ISO).
function RelationDetailsForm({
  initial,
  pending,
  onCancel,
  onSave,
}: {
  initial: PartnerEdgeInfo | null;
  pending: boolean;
  onCancel: () => void;
  onSave: (details: RelationDetails, dirty: RelationDetailField[]) => void;
}) {
  const t = useT();
  const start = useMemo<RelationDetails>(
    () => ({
      relationshipType: initial?.relationshipType ?? null,
      marriageDateRaw: initial?.date ?? "",
      marriagePlace: initial?.place ?? "",
      ended: !!initial?.isEnded,
      endDateRaw: initial?.endDate ?? "",
      endPlace: initial?.endPlace ?? "",
    }),
    [initial]
  );
  const [form, setForm] = useState<RelationDetails>(start);

  const dirty: RelationDetailField[] = [];
  if (form.relationshipType !== start.relationshipType) dirty.push("relationshipType");
  if (form.marriageDateRaw !== start.marriageDateRaw) dirty.push("marriageDateRaw");
  if (form.marriagePlace !== start.marriagePlace) dirty.push("marriagePlace");
  if (form.ended !== start.ended) dirty.push("ended");
  if (form.endDateRaw !== start.endDateRaw) dirty.push("endDateRaw");
  if (form.endPlace !== start.endPlace) dirty.push("endPlace");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(form, dirty);
      }}
      className="mt-1.5 space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-2.5 text-xs"
    >
      <Field label={t("relTypeLabel")}>
        <select
          value={form.relationshipType ?? ""}
          onChange={(e) =>
            setForm({
              ...form,
              relationshipType:
                e.target.value === ""
                  ? null
                  : (e.target.value as PartnerRelationshipType),
            })
          }
          className={inputCls}
        >
          <option value="">—</option>
          {RELATIONSHIP_TYPES.map((k) => (
            <option key={k} value={k}>
              {relationshipTypeLabel(k, t)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("marriageDateLabel")}>
        <DateInput
          value={form.marriageDateRaw}
          onChange={(iso) => setForm({ ...form, marriageDateRaw: iso })}
          ariaLabel={t("marriageDateLabel")}
        />
      </Field>
      <Field label={t("marriagePlaceLabel")}>
        <input
          value={form.marriagePlace}
          onChange={(e) => setForm({ ...form, marriagePlace: e.target.value })}
          className={inputCls}
        />
      </Field>
      {/* Status is deliberately its OWN field, not a value in the type
          dropdown above. "Divorced" is what happened to a relationship,
          not what kind it was: folding it into the type would throw away
          whether the couple were married at the town hall, in church, or
          living apart together — and the canvas keys its dashed line and
          "gesch. 1975" label off this flag, not off the type. */}
      <Field label={t("relStatusLabel")}>
        <select
          value={form.ended ? "ended" : "active"}
          onChange={(e) => setForm({ ...form, ended: e.target.value === "ended" })}
          className={inputCls}
        >
          <option value="active">{t("relStatusActive")}</option>
          <option value="ended">
            {isMarriageType(form.relationshipType)
              ? t("relStatusDivorced")
              : t("relStatusEnded")}
          </option>
        </select>
      </Field>
      {form.ended ? (
        <>
          <Field label={t("divorceDateOptional")}>
            <DateInput
              value={form.endDateRaw}
              onChange={(iso) => setForm({ ...form, endDateRaw: iso })}
              ariaLabel={t("divorceDateOptional")}
            />
          </Field>
          <Field label={t("divorcePlaceOptional")}>
            <input
              value={form.endPlace}
              onChange={(e) => setForm({ ...form, endPlace: e.target.value })}
              className={inputCls}
            />
          </Field>
        </>
      ) : null}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="submit"
          disabled={pending || dirty.length === 0}
          className="rounded bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {t("save")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed"
        >
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

// Haza-Data's INLEVEN flag is unreliable — in the demo data many
// still-living people have it set to "N" (not alive) because it was
// never updated from the default. Only trust a "Deceased" reading when
// we have a second signal: a known death date in the raw Haza column.
// The user can always set it explicitly via the edit form.

export const inputCls =
  "w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";

// Returns a displayable date string if it looks like a real date, else null.
// Mirrors the same logic in lib/tree/fetch.ts.
function parsableDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s;
  return null;
}

// Maps relation kind string to the numeric code used in TreeRelation tuples.
function kindCode(kind: RelationKind): 1 | 3 | 9 {
  if (kind === "partner") return 1;
  if (kind === "parent_child") return 3;
  return 9; // lives_with
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// "12 maart 1975 · Crooswijk" — whichever halves are known.
function burialSummary(e: DrawerLifeEvent): string {
  const parts = [
    formatDateEuropean(e.eventDate) ?? "",
    e.placeName ?? e.placeText ?? "",
  ].filter(Boolean);
  return parts.join(" · ");
}
