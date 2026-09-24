"use client";
import { ContentTranslation, useContentTranslation } from "./ContentTranslation";
import { LinkedNotes } from "./LinkedNotes";
import { SourceSection } from "./SourceSection";
import { ExplanationField, useExplanation } from "@/components/collaboration/ExplanationField";
import { PersonCollaboration } from "@/components/collaboration/PersonCollaboration";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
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
import { composeFullName, nameMatchesParts, splitFullName } from "@/lib/names";
import { createdRelationTuple, createdTreePerson } from "@/lib/tree/created-person";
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
import { AlbumsView } from "@/components/albums/AlbumsView";
import { PhotoGallerySection } from "./PhotoGallerySection";
import { Model3dSection } from "./Model3dSection";
import { FindsSection } from "./FindsSection";
import DateInput from "./DateInput";
import {
  deathCircumstances,
  primaryBurialEvent,
  usePersonEvents,
  type DrawerLifeEvent,
  type PersonEvents,
} from "./usePersonEvents";
import { useT } from "@/lib/i18n/context";
import { Dialog } from "@/components/ui/Dialog";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { reunionEligible } from "@/lib/ai/reunion";
import { Spinner } from "@/components/ui/Spinner";
import {
  ProfilePhotoCropDialog,
  ProfilePhotoLightbox,
} from "./ProfilePhotoDialogs";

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

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M3.5 8.5l3 3 6-7" />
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



// Quiet secondary action under a relation row. Deliberately a real
// button — the previous dotted-underline text links read as spellcheck
// squiggles rather than as something you can press.
function RelationActionButton({
  icon,
  label,
  title,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  // Long, explicit wording ("Relatie bewerken…") that would wrap if it
  // were the visible label in a 360 px drawer.
  title?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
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
  presentation?: "drawer" | "page";
  canEdit: boolean;
  onPrepareEdit?: () => Promise<boolean>;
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
  // Set by the /share/{code} viewer for a session-less visitor. Suppresses
  // every lazy fetch that would 401 anonymously (details, life events,
  // medical, gallery) and every section and link that has nothing to show
  // without them — Edit, timeline, medical, photo gallery, and the
  // records/health/changes links, none of which have a session-less
  // server side to talk to. ReadView and RelationsSection work from the
  // payload alone and stay.
  restricted?: boolean;
  // Set alongside `restricted` when the drawer is open on a share link
  // whose creator turned notes on. Redirects the lazy details fetch to
  // the session-less share route instead of the member one, scoped to
  // that one share's code.
  shareContext?: { code: string; showNotes: boolean };
  onFocus: (id: string) => void;
  onCenterPerson?: (id: string) => void;
  onClose: () => void;
  onPatchPerson: (updated: TreePerson) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
  // Adds a person the drawer just created to the local payload, with the
  // edge that was written alongside them. Separate from onPatchPerson,
  // which updates someone the canvas already knows about — a created
  // person is in no payload yet, so a map-over-existing patch would
  // silently drop them and the tree would look unchanged.
  onPersonCreated: (person: TreePerson, relations: TreeRelation[]) => void;
  // Removes the given person ids from the local payload after a bulk
  // hide succeeds, so the tree updates without a full reload. FamilyTreeViewer
  // chooses between "filter out" (when showHidden is off) and "mark hidden"
  // (when the admin has it on) based on current state.
  onBulkHide: (personIds: string[]) => void;
  // Opens the records overlay on this person instead of navigating to the
  // standalone /records page. Only the V6 viewer wires this up (owner/
  // admin/editor, not share mode); the legacy viewer and share mode fall
  // back to the plain link.
  onOpenRecords?: (personId: string) => void;
  // Opens the records overlay pre-focused on one Vondsten find rather
  // than a general search. Same availability as onOpenRecords — the V6
  // viewer only, for the same reason.
  onReviewHint?: (hintId: string, personId: string) => void;
  // Opens Weerzien on this person. Presence of the callback is the whole
  // gate, same convention as onOpenRecords: the viewer decides (share
  // mode off, AI configured, the tree has it enabled) and the drawer only
  // adds the eligibility check that depends on the person in front of it.
  // Unlike onOpenRecords this is offered to every role, viewers included
  // — the portrayal has no tools and writes nothing.
  onOpenReunion?: (personId: string) => void;
  // The tree has photo colourising switched on, the deployment holds a
  // Replicate key, and this member may write. Passed down rather than
  // read here: the drawer has no view of tree_ai_settings, and giving it
  // one would mean a settings fetch on every person switch.
  canColorize?: boolean;
  // Set once by the header's Tools menu (via ?open=colorize|model3d) to
  // land scrolled to a specific section instead of the top of the drawer.
  // Consumed on mount/person-change only — the caller clears it from the
  // URL, this prop just needs to reflect that one request.
  scrollToSection?: "photos" | "model3d" | null;
}

function PersonDrawerImpl({
  presentation = "drawer",
  canEdit,
  treeId,
  person,
  relations,
  allPersons,
  indexes,
  canManagePrivacy,
  restricted = false,
  shareContext,
  onFocus,
  onPrepareEdit,
  onCenterPerson,
  onClose,
  onPatchPerson,
  onPatchRelations,
  onPersonCreated,
  onBulkHide,
  onOpenRecords,
  onReviewHint,
  onOpenReunion,
  canColorize = false,
  scrollToSection = null,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [preparingEdit, setPreparingEdit] = useState(false);
  const [editRequested, setEditing] = useState(false);
  const editing = canEdit && !restricted && editRequested;
  // Reset on revocation so a later promotion cannot reopen the form.
  if (editRequested && (!canEdit || restricted)) setEditing(false);
  const [justSaved, setJustSaved] = useState(false);
  const photoSectionRef = useRef<HTMLDivElement | null>(null);
  const model3dSectionRef = useRef<HTMLDivElement | null>(null);
  // Whichever of the two the caller asked for but the drawer didn't
  // render this time (not colorize-eligible, not reunion-eligible, …) —
  // shown as a small inline notice instead of the request silently doing
  // nothing.
  const [missingSection, setMissingSection] = useState<
    "photos" | "model3d" | null
  >(null);

  useEffect(() => {
    if (!scrollToSection || !person) return;
    const ref =
      scrollToSection === "photos" ? photoSectionRef : model3dSectionRef;
    if (ref.current) {
      ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
      setMissingSection(null);
    } else {
      setMissingSection(scrollToSection);
    }
    // Person-keyed as well as section-keyed: navigating Tools → Colorize
    // while already on someone else's drawer must still scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToSection, person?.id]);
  // Mirrors the person form's dirty state so leaving edit mode — via
  // Klaar, the × or Escape — can't quietly drop typed-but-unsaved work.
  const [formDirty, setFormDirty] = useState(false);
  // Which exit the user asked for while the form was dirty, held until
  // they confirm. null = no guard showing.
  const [leaveIntent, setLeaveIntent] = useState<null | "exitEdit" | "closeDrawer" | "expand">(
    null
  );

  // One events fetch per drawer open, shared by the Life events section
  // and the Death section's burial/cremation fields. Hoisted here so
  // toggling read ↔ edit doesn't refetch. Restricted mode passes null —
  // the endpoint needs a session, and TimelineSection doesn't render
  // there anyway.
  const personEvents = usePersonEvents(restricted ? null : person?.id ?? null);

  // Reset edit mode whenever the focused person changes.
  useEffect(() => {
    setEditing(false); // eslint-disable-line react-hooks/set-state-in-effect
    setJustSaved(false);
    setLeaveIntent(null);
  }, [person?.id]);

  // The "saved" confirmation is a flash, not a state to dismiss.
  useEffect(() => {
    if (!justSaved) return;
    const id = setTimeout(() => setJustSaved(false), 2600);
    return () => clearTimeout(id);
  }, [justSaved]);

  // Nothing left to lose → nothing left to warn about. Covers the user
  // who answers the guard by scrolling down and pressing Save (or Undo)
  // instead of picking one of its two buttons.
  useEffect(() => {
    if (!formDirty) setLeaveIntent(null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [formDirty]);

  // Close on Escape — unless there are unsaved edits, in which case the
  // first Escape dismisses the guard and the drawer stays put. Losing a
  // half-typed record to a stray keypress is not a recoverable mistake.
  useEffect(() => {
    if (!person || presentation === "page") return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (leaveIntent) {
        setLeaveIntent(null);
        return;
      }
      if (editing && formDirty) {
        setLeaveIntent("closeDrawer");
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [person, onClose, editing, formDirty, leaveIntent, presentation]);

  // Lazy-load the fields omitted from the slim tree payload: notes, raw
  // birth / death strings. Fires once per distinct person.id when the
  // drawer opens on a person whose details haven't been fetched yet.
  // Patches the result into the parent's payload so later drawer opens
  // on the same person hit the cache.
  const personId = person?.id;
  const needsDetails =
    person !== null && person.notes === null && (!restricted || !!shareContext?.showNotes);
  useEffect(() => {
    if (!personId || !needsDetails) return;
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const url = shareContext
          ? `/api/share/${shareContext.code}/person/${personId}`
          : `/api/persons/${personId}`;
        const res = await fetch(url, { cache: "no-store", signal: controller.signal });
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
        // Network error (or abort) — the Edit button stays disabled,
        // avoiding the risk of overwriting real notes with an empty string.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [personId, needsDetails, person, onPatchPerson, shareContext]);

  if (!person) return null;

  const genderLabel =
    person.gender === "M"
      ? t("genderMale")
      : person.gender === "V"
      ? t("genderFemale")
      : t("genderUnknown");

  return (
    // Below md this is a bottom sheet over the canvas (its host renders
    // the scrim); at md+ it is the classic 360px sidebar in the flex
    // row. Same element either way — the drawer's heavy edit state must
    // survive a breakpoint crossing, so no portal/remount.
    <aside aria-label={person.name || t("unnamed")} className={presentation === "page" ? "w-full min-w-0 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm" : "fixed inset-x-0 bottom-0 z-40 flex h-[85dvh] w-full flex-col rounded-t-2xl border-t border-neutral-200 bg-white pb-safe shadow-2xl md:static md:inset-x-auto md:bottom-auto md:z-auto md:h-full md:w-[360px] md:shrink-0 md:rounded-none md:border-l md:border-t-0 md:pb-0 md:shadow-none"}>
      <header className="shrink-0 border-b border-neutral-200 px-4 py-3">
        {presentation === "page" ? (
          <button type="button" onClick={() => {
            if (editing && formDirty) setLeaveIntent("closeDrawer");
            else onClose();
          }} className="mb-3 inline-flex min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400">
            <span aria-hidden="true">←</span>{t("personBackToTree")}
          </button>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div role={presentation === "page" ? "heading" : undefined} aria-level={presentation === "page" ? 1 : undefined} className={presentation === "page" ? "break-words text-2xl font-semibold tracking-tight text-neutral-900 sm:text-3xl" : "truncate text-[15px] font-semibold tracking-tight text-neutral-900"}>
              {person.name || t("unnamed")}
            </div>
            <div className="truncate text-xs text-neutral-500">
              {genderLabel}
              {person.nickname ? ` · "${person.nickname}"` : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* One switch for the whole panel: everything below is
                read-only until this is pressed, then every section — person
                fields, life events, medical, relations — turns editable at
                once. It does NOT save. Each section keeps its own Save, the
                way a settings page does, so a change is committed where it
                was made; this button only leaves edit mode. */}
            {justSaved && !formDirty ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-green-50 px-2 py-1 text-xs font-medium text-green-700">
                <CheckIcon className="h-3.5 w-3.5" />
                {t("saved")}
              </span>
            ) : null}
            {/* Meet is an optional action; keep it quieter than Edit. */}
            {onOpenReunion && !restricted && reunionEligible(person) ? (
              <button
                type="button"
                onClick={() => onOpenReunion(person.id)}
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5 shrink-0"
                >
                  <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.6" />
                  <circle cx="8" cy="6.6" r="1.7" />
                  <path d="M4.4 12.4c.5-1.9 2-2.9 3.6-2.9s3.1 1 3.6 2.9" />
                </svg>
                {t("reunionMeetShort")}
              </button>
            ) : null}
            {restricted || !canEdit ? null : (
              <button
                type="button"
                onClick={async () => {
                  if (!editing && onPrepareEdit) {
                    setPreparingEdit(true);
                    try { if (!await onPrepareEdit()) return; }
                    finally { setPreparingEdit(false); }
                  }
                  if (editing && formDirty) {
                    setLeaveIntent("exitEdit");
                    return;
                  }
                  setJustSaved(false);
                  setLeaveIntent(null);
                  setEditing((v) => !v);
                }}
                disabled={person.notes === null || preparingEdit}
                aria-busy={preparingEdit}
                className={btnSecondaryCls}
              >
                {editing ? (
                  <CheckIcon className="h-3.5 w-3.5 text-neutral-400" />
                ) : (
                  <PencilIcon className="h-3.5 w-3.5 text-neutral-400" />
                )}
                {preparingEdit ? t("loading") : editing ? t("done") : t("edit")}
              </button>
            )}
            {presentation === "drawer" ? <button
              type="button"
              onClick={() => {
                if (editing && formDirty) {
                  setLeaveIntent("closeDrawer");
                  return;
                }
                onClose();
              }}
              aria-label="Close"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300"
            >
              <CloseIcon className="h-4 w-4" />
            </button> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-2">
        {!restricted && presentation === "drawer" ? (
          <Link
            href={`/t/${treeId}/persons/${person.id}`}
            onClick={(event) => {
              if (editing && formDirty) {
                event.preventDefault();
                setLeaveIntent("expand");
              }
            }}
            className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4"><path d="M12 3h5v5M17 3l-7 7M8 3H3v14h14v-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {t("personOpenFullPage")}
          </Link>
        ) : null}
        {onCenterPerson ? (
          <button
            type="button"
            onClick={() => onCenterPerson(person.id)}
            className="mt-3 inline-flex min-h-9 max-w-full items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-left text-xs font-medium leading-snug text-neutral-600 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              className="h-4 w-4 shrink-0 text-neutral-500"
            >
              <circle cx="10" cy="10" r="5.5" />
              <circle cx="10" cy="10" r="1.5" />
              <path d="M10 2v3M10 15v3M2 10h3M15 10h3" />
            </svg>
            <span>{t("centerTreeOnPerson")}</span>
          </button>
        ) : null}
        </div>
      </header>

      {/* Leave guard. Only reachable by asking to leave edit mode with
          unsaved fields, so it costs nothing in the normal flow. */}
      {leaveIntent && editing && formDirty ? (
        <div
          role="alert"
          className="border-b border-amber-200 bg-amber-50 px-4 py-3"
        >
          <div className="text-xs font-semibold text-amber-900">
            {t("unsavedLeaveTitle")}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-amber-800">
            {t("unsavedLeaveHelp")}
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            {/* No autoFocus: the banner can be raised by Escape while
                the caret is in a field, and yanking focus out of a
                half-typed note to answer a warning is its own small
                data-loss. The banner is loud enough to find. */}
            <button
              type="button"
              onClick={() => setLeaveIntent(null)}
              className={btnPrimaryCls}
            >
              {t("keepEditing")}
            </button>
            <button
              type="button"
              onClick={() => {
                const intent = leaveIntent;
                setLeaveIntent(null);
                setFormDirty(false);
                setEditing(false);
                setJustSaved(false);
                if (intent === "closeDrawer") onClose();
                if (intent === "expand") router.push(`/t/${treeId}/persons/${person.id}`);
              }}
              className={btnSecondaryCls}
            >
              {t("discardAndClose")}
            </button>
          </div>
        </div>
      ) : null}

      <div className={presentation === "page" ? "min-w-0 break-words p-1 sm:p-4" : "min-h-0 flex-1 overflow-y-auto"}>
        <ContentTranslation
          key={person.id}
          treeId={treeId}
          enabled={!restricted && !editing}
          texts={[
            person.notes ?? "",
            ...personEvents.events.flatMap((event) => [
              event.profession ?? "",
              event.kind === "alias" ? "" : event.specification ?? "",
              event.info ?? "",
            ]),
          ]}
        >
        {editing && person.notes !== null ? (
          <EditForm
            treeId={treeId}
            person={person}
            indexes={indexes}
            canManagePrivacy={canManagePrivacy}
            personEvents={personEvents}
            onDirtyChange={setFormDirty}
            onPatchPerson={onPatchPerson}
            onBulkHide={onBulkHide}
          />
        ) : (
          <ReadView person={person} personEvents={personEvents} />
        )}
        {/* Timeline and medical were previously duplicated — one copy
            inside ReadView, another inside EditForm, each with its own
            fetch and its own row state. The drawer owns them once now,
            so switching modes no longer remounts them.

            Each of the three draws its own top rule. They hide
            themselves when they have nothing to show and the drawer is
            in read mode, and a wrapper div here would survive that as a
            hairline across the panel with no section under it. */}
        {restricted ? null : (
          <>
            <SourceSection
              key={`sources-${person.id}`}
              treeId={treeId} personId={person.id} personVersion={person.updatedAt}
              editing={editing}
              onSaved={(saved) => { if (saved) onPatchPerson({ ...person, ...saved }); setJustSaved(true); }}
            />
            <TimelineSection
              treeId={treeId}
              personId={person.id}
              personEvents={personEvents}
              editing={editing}
              onSaved={() => setJustSaved(true)}
            />
            <MedicalSection
              treeId={treeId}
              personId={person.id}
              editing={editing}
              canManagePrivacy={canManagePrivacy}
              onSaved={() => setJustSaved(true)}
            />
            {/* Lazy-loaded per person like the two above, and mounted by the
                drawer rather than by ReadView/EditForm so switching modes
                doesn't remount it and re-fetch the gallery. */}
            <div ref={photoSectionRef}>
              <AlbumsView key={`albums-${person.id}`} treeId={treeId} personId={person.id} />
              <PhotoGallerySection
                treeId={treeId}
                personId={person.id}
                editing={editing}
                canColorize={canColorize}
                onSaved={() => setJustSaved(true)}
              />
            </div>
            {/* Generation tier of Weerzien Phase E. Same three-part gate
                as the header's Weerzien button (deceased + eligible +
                not restricted) plus canManagePrivacy — queuing a 3D
                likeness of the dead is a privacy decision, so this is
                offered to owners/admins only, unlike the button above
                which every role gets. */}
            {canManagePrivacy && onOpenReunion && !restricted && reunionEligible(person) ? (
              <div ref={model3dSectionRef}>
                <Model3dSection
                  treeId={treeId}
                  personId={person.id}
                  onOpenReunion={() => onOpenReunion(person.id)}
                />
              </div>
            ) : null}
            {missingSection ? (
              <p className="border-t border-neutral-100 px-4 py-3 text-sm text-neutral-500">
                {t("navToolNotAvailable")}
              </p>
            ) : null}
            {/* Deceased only — the same gate the search panel and the
                enrich route both enforce. A living person's drawer never
                even asks whether Vondsten found anything about them. */}
            {person.alive === false && onReviewHint ? (
              <FindsSection
                personVersion={person.updatedAt}
                treeId={treeId}
                personId={person.id}
                onReviewHint={onReviewHint}
              />
            ) : null}
          </>
        )}
        <PersonCollaboration key={`collaboration-${person.id}`} treeId={treeId} personId={person.id}/>
        <RelationsSection
          treeId={treeId}
          person={person}
          relations={relations}
          allPersons={allPersons}
          indexes={indexes}
          onFocus={onFocus}
          onPatchRelations={onPatchRelations}
          onPersonCreated={onPersonCreated}
          editing={editing}
          restricted={restricted || !canEdit}
          onSaved={() => setJustSaved(true)}
        />

        {/* The two "elsewhere" links. Both sit at the very bottom
            because both are asked after reading the record itself.

            The health report used to hang off the medical section, which
            now hides itself when the person has no conditions — and the
            report is about their *ancestors*, so that is exactly when it
            matters most. Down here it is in one place regardless of what
            the sections above decided to show.

            All three lead to member-only pages, so none render here in
            restricted mode. */}
        {restricted ? null : (
          <div className="border-t border-neutral-100 px-4 py-2">
            {/* block + py-1.5 rather than inline-block: at 11px an inline
                link is a ~15px-tall tap target on a phone. */}
            {/* Records. One door, not two: the workspace decides which of
                its two panels to open based on who's focused, and offers
                the external search only for somebody recorded as
                deceased. Putting that rule in one place is what keeps a
                living relative's name out of a third-party index.

                onOpenRecords opens the overlay in place (V6 viewer);
                without it — the legacy viewer, or share mode, where the
                prop is never passed — this falls back to the standalone
                page it always was. */}
            {onOpenRecords ? (
              <button
                type="button"
                onClick={() => onOpenRecords(person.id)}
                className="block w-full py-1.5 text-left text-[11px] text-neutral-500 hover:text-neutral-800"
              >
                {person.alive === false ? t("drawerFindRecords") : t("drawerScanRecord")}{" "}
                <span aria-hidden>→</span>
              </button>
            ) : canEdit ? (
              <Link
                href={`/t/${treeId}/records?personId=${person.id}`}
                className="block py-1.5 text-[11px] text-neutral-500 hover:text-neutral-800"
              >
                {person.alive === false ? t("drawerFindRecords") : t("drawerScanRecord")}{" "}
                <span aria-hidden>→</span>
              </Link>
            ) : null}
            <Link
              href={`/t/${treeId}/health/${person.id}`}
              className="block py-1.5 text-[11px] text-neutral-500 hover:text-neutral-800"
            >
              {t("viewHealthReport")} <span aria-hidden>→</span>
            </Link>
            <Link
              href={`/t/${treeId}/changes?person=${person.id}`}
              className="block py-1.5 text-[11px] text-neutral-500 hover:text-neutral-800"
            >
              {t("viewPersonHistory")} <span aria-hidden>→</span>
            </Link>
          </div>
        )}
        </ContentTranslation>
      </div>

    </aside>
  );
}

// Memoized AT THE SOURCE MODULE, deliberately. Both tree viewers pull the
// drawer in through `next/dynamic`, and that wrapper component is not
// itself memoized — wrapping at the call site would never bail out. This
// is a ~3.2k-line subtree that re-rendered on every viewport-version bump
// from the canvas (i.e. every frame of a pan or fling) purely because its
// parent re-rendered. Its props are all stable references from the
// viewer, so a shallow compare bails out on every one of those.
export const PersonDrawer = memo(PersonDrawerImpl);

// Life-events timeline. The fetch itself lives in usePersonEvents, one
// level up, because the Death section's burial/cremation fields read
// the same rows.
function TimelineSection({
  treeId,
  personId,
  personEvents,
  editing,
  onSaved,
}: {
  treeId: string;
  personId: string;
  personEvents: PersonEvents;
  // Drawer-wide edit mode. Off = read-only: no add, no per-row edit or
  // delete. The list itself is always visible.
  editing: boolean;
  onSaved: () => void;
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
  // Nothing recorded, nobody editing: no section at all. A header over
  // "No life events yet." spends two lines of a 360px drawer saying
  // nothing. Edit mode still shows it — the dashed Add button is where
  // you go to record the first one, so the section stays discoverable
  // exactly where it can be acted on.
  if (!editing && events.length === 0 && editingId === null) return null;

  function handleSaved(row: LifeEventRow, replacingId: string | null) {
    applySaved(row, replacingId);
    setEditingId(null);
    onSaved();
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

  const showAddButton = editing && editingId !== "__new__";

  return (
    // The rule lives on the section, not on a wrapper in the drawer: a
    // section that hides itself would otherwise leave its wrapper behind
    // as a stray hairline.
    <section className="border-t border-neutral-100 px-4 pt-3 pb-4">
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
        // Only reachable in edit mode — read mode with an empty list
        // returned null above.
        <button
          type="button"
          onClick={() => setEditingId("__new__")}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 px-3 py-4 text-xs text-neutral-500 hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-200"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {t("addEvent")}
        </button>
      ) : (
        <ol className="space-y-1">
          {events.map((e) =>
            // Relation-linked rows (divorce, church wedding, banns,
            // marriage witness — visible since migration 0045) belong to
            // the couple, not to this person. They render read-only and
            // are edited from the Relations section instead.
            editing && editingId === e.id && !e.relationId ? (
              <li key={e.id} className="py-1">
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
                readOnly={!editing || !!e.relationId}
                onEdit={() => setEditingId(e.id)}
                onDelete={() => handleRowDelete(e.id)}
                deleting={deletingId === e.id}
              />
            )
          )}
          {editing && editingId === "__new__" ? (
            <li className="py-1">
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

  // Same card as a relation and a condition: the event names itself on
  // the first line, and every other fact arrives with its own label.
  // The old row put the year in a narrow monospace column and ran
  // everything else together with dots — "Doop · Kolobrzeg (Polen)" —
  // so a place, a profession and a free-text note were all just items
  // in a run, and the reader had to infer which was which.
  const translateContent = useContentTranslation();
  const rows = timelineFacts({
    ...e,
    profession: e.profession ? translateContent(e.profession) : e.profession,
    specification: e.specification && e.kind !== "alias" ? translateContent(e.specification) : e.specification,
    info: e.info ? translateContent(e.info) : e.info,
  }, t);

  return (
    <li className="rounded-md border border-neutral-200 px-2 py-1 text-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 flex-1 break-words pt-0.5 text-neutral-900">
          {eventKindLabel(e.kind, t)}
          {e.isPrimary ? (
            <span className="ml-1.5 rounded bg-neutral-200 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
              {t("primaryBadge")}
            </span>
          ) : null}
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
      </div>

      {/* An event with nothing but a kind gets no rule under its title —
          the border would promise facts that aren't there. */}
      {rows.length ? (
        <dl className="mt-1.5 divide-y divide-neutral-100 border-t border-neutral-100 pt-0.5">
          {rows.map((r) => (
            <RelationDetailRow key={r.label} label={r.label} value={r.value} />
          ))}
        </dl>
      ) : null}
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
                {t("confirmDeleteEvent")}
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

// The event's facts, in the order they read best, each one carrying the
// same label the editor uses for that field. Different event kinds lean
// on different fields, so rather than branching per kind we list
// whatever is filled in — the labels are what keep a profession, a
// residence and a free-text note apart, which is the job the old
// dot-separated run left to the reader.
function timelineFacts(
  e: DrawerLifeEvent,
  t: ReturnType<typeof useT>
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const push = (label: string, value: string | null | undefined) => {
    if (value) rows.push({ label, value });
  };

  // Both dates go through the same formatter as the person card, so a
  // year-only event reads "1998" rather than "1998-00-00". The end date
  // is only worth a row when it actually diverges (DATUM_2 is often a
  // copy of DATUM).
  const date = formatDateEuropean(e.eventDate);
  const endDate = formatDateEuropean(e.eventDateEnd ?? null);
  push(t("eventDateStart"), date);
  if (endDate !== date) push(t("eventDateEnd"), endDate);

  const place = e.placeName ?? e.placeText;
  push(t("eventPlaceLabel"), place);
  push(t("eventAreaLabel"), e.area);
  push(t("eventHouseNumberLabel"), e.houseNumber);
  // Skipped when it just repeats the place — with its own label it
  // wouldn't be confusing, only redundant, and the card is short.
  if (e.residence !== place) push(t("eventResidenceLabel"), e.residence);
  push(t("eventProfessionLabel"), e.profession);
  if (e.ageAtEvent != null) {
    rows.push({ label: t("eventAgeLabel"), value: String(e.ageAtEvent) });
  }
  // Relation-linked events (a divorce, a church wedding, banns) name the
  // other half of the couple. It used to trail the kind as "with X",
  // which read as part of the event's name.
  push(t("eventPartnerLabel"), e.relationOtherPersonName);
  push(t("eventSpecificationLabel"), e.specification);
  push(t("eventInfoLabel"), e.info);

  return rows;
}

function ReadView({
  person,
  personEvents,
}: {
  person: TreePerson;
  personEvents: PersonEvents;
}) {
  const t = useT();
  const translateContent = useContentTranslation();
  const events = personEvents.events;
  // Burial/cremation and manner-of-death both live in life_events, not
  // on the person row — they'd otherwise only be findable by scrolling
  // the timeline, which is exactly the complaint that started this.
  const burial = primaryBurialEvent(events);
  const circumstances = deathCircumstances(events);
  // Track the specific failing avatarPath instead of a boolean so a
  // new upload's path doesn't inherit the old broken state.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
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
      <section className="space-y-3 px-4 pt-3 pb-3">
        <SectionHeader>{t("personSection")}</SectionHeader>
        {avatarUrl ? (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              onClick={() => setPhotoOpen(true)}
              aria-label={t("openProfilePhoto")}
              title={t("openProfilePhoto")}
              className="group relative rounded-full focus:outline-none focus:ring-2 focus:ring-neutral-500 focus:ring-offset-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={avatarUrl}
                alt={person.name}
                className="h-28 w-28 rounded-full object-cover ring-1 ring-neutral-200 shadow-sm transition group-hover:brightness-90"
                onError={() => setBrokenPath(person.avatarPath)}
              />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/0 text-xl text-white opacity-0 transition group-hover:bg-black/20 group-hover:opacity-100" aria-hidden>
                ↗
              </span>
            </button>
            {photoOpen ? (
              <ProfilePhotoLightbox src={avatarUrl} alt={person.name} onClose={() => setPhotoOpen(false)} />
            ) : null}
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
          <Row always label={t("fullName")} value={person.name} />
          <Row label={t("firstName")} value={person.firstName} />
          <Row label={t("middleName")} value={person.middleName} />
          <Row label={t("surname")} value={person.surname} />
          <Row label={t("birth")} value={formatDateEuropean(person.birth) ?? ""} />
          <Row label={t("birthPlace")} value={person.birthPlace ?? ""} />
          <Row label={t("death")} value={formatDateEuropean(person.death) ?? ""} />
          <Row label={t("deathPlace")} value={person.deathPlace ?? ""} />
          {burial ? (
            // `always`: the row only exists when a burial event does, and
            // an undated, placeless burial is still worth knowing about.
            // Dropping it would delete the only trace of that event here.
            <Row
              always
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
                .map((e) => capitalizeFirst(translateContent(e.specification ?? "")) || t("eventDeathCircumstance"))
                .join(" · ")}
            />
          ) : null}
          <Row always label={t("status")} value={statusLabel()} />
        </dl>
        {/* Notes are free text and can run to paragraphs — a truncating
            one-line row would hide most of it, so it gets its own block.
            `notes` is null until the detail fetch lands. */}
        {person.notes ? (
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              {t("familyStory")}
            </div>
            <div className="whitespace-pre-wrap rounded-lg border border-neutral-200 bg-neutral-50 p-2.5 text-sm text-neutral-800">
              <LinkedNotes text={translateContent(person.notes)} />
            </div>
          </div>
        ) : null}
        {person.isPlaceholder ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            {t("placeholderNotice")}
          </div>
        ) : null}
      </section>
    </>
  );
}

// One line of the record card. A field nobody filled in doesn't get a
// row: on a living person the death block was three dashes deep, and
// "Overlijdensplaats —" tells the reader nothing the empty
// "Overlijden" above it didn't. The edit form still lists every field
// whether or not it holds anything, so a blank one stays discoverable —
// that is where you go to fill it in, and it is the answer to the worry
// that a missing row reads as "not a field here".
//
// `always` keeps a row that must not vanish: the name the card is about,
// the living/deceased status, and a burial we know happened but can't
// date. Those few still show the dimmed dash, because there the absence
// is the fact.
function Row({
  label,
  value,
  always,
}: {
  label: string;
  value: string;
  always?: boolean;
}) {
  if (!value && !always) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-neutral-100 px-3 py-1.5 last:border-b-0">
      <dt className="shrink-0 text-xs text-neutral-500">{label}</dt>
      <dd
        className={`min-w-0 break-words text-right text-sm ${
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
  onDirtyChange,
  onPatchPerson,
  onBulkHide,
}: {
  treeId: string;
  person: TreePerson;
  indexes: TreeIndexes;
  canManagePrivacy: boolean;
  personEvents: PersonEvents;
  // Reports whether this form holds unsaved edits, so the drawer's
  // header can stop "Klaar" from silently throwing them away.
  onDirtyChange: (dirty: boolean) => void;
  onPatchPerson: (updated: TreePerson) => void;
  onBulkHide: (personIds: string[]) => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Short-lived "Opgeslagen" next to the Save button. A successful save
  // otherwise announces itself only by the button going quiet, which is
  // indistinguishable from a click that didn't register.
  const [savedFlash, setSavedFlash] = useState(false);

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
  const explanation = useExplanation();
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
      const result = await deleteLifeEvent(treeId, burialEvent.id, explanation.context({burialEvent:burialEvent.id,remove:true}));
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
      const result = await createLifeEvent(treeId, person.id, edits, explanation.context({personId:person.id,edits,event:true}));
      if (!result.ok) return result.message;
      personEvents.applySaved(result.event, null);
      return null;
    }
    const result = await updateLifeEvent(
      treeId,
      burialEvent.id,
      burialEvent.updatedAt ?? "",
      edits,
      explanation.context({event:burialEvent.id,edits})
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
  const sectionDirty = dirty || burialDirty;

  // Keep the drawer's leave-guard in step with this form. setState
  // setters are referentially stable, so the cleanup only runs when the
  // form really unmounts — which is exactly when the guard should lift.
  useEffect(() => {
    onDirtyChange(sectionDirty);
  }, [sectionDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (!savedFlash) return;
    const id = setTimeout(() => setSavedFlash(false), 2600);
    return () => clearTimeout(id);
  }, [savedFlash]);

  // Put the fields back the way they were loaded, without leaving edit
  // mode — the header's Klaar does that, and only that.
  function revert() {
    setError(null);
    setSavedFlash(false);
    setForm(initial);
    setBurial(initialBurial);
  }

  function save() {
    setError(null);
    setSavedFlash(false);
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
              explanation: explanation.context({id:person.id,expected:person.updatedAt,form}),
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
          // What actually landed in the row: trimmed, and deceased if a
          // death date was given. The form is re-seeded from this same
          // object so the dirty check settles — typing a trailing space
          // used to leave the panel claiming unsaved work forever,
          // because the saved value was trimmed and the field wasn't.
          const saved: PersonEdits = {
            ...form,
            name: form.name.trim(),
            firstName: form.firstName.trim(),
            middleName: form.middleName.trim(),
            surname: form.surname.trim(),
            nickname: form.nickname.trim(),
            birthDateRaw: form.birthDateRaw.trim(),
            deathDateRaw: form.deathDateRaw.trim(),
            birthPlace: form.birthPlace.trim(),
            deathPlace: form.deathPlace.trim(),
            alive: form.deathDateRaw.trim() ? false : form.alive,
          };
          setForm(saved);
          // Patch local state immediately — no server round-trip needed.
          onPatchPerson({
            ...person,
            name: saved.name,
            firstName: saved.firstName,
            middleName: saved.middleName,
            surname: saved.surname,
            nickname: saved.nickname,
            gender: saved.gender,
            birthRaw: saved.birthDateRaw || null,
            birth: parsableDate(saved.birthDateRaw),
            birthPlace: saved.birthPlace || null,
            deathRaw: saved.deathDateRaw || null,
            death: parsableDate(saved.deathDateRaw),
            deathPlace: saved.deathPlace || null,
            alive: saved.alive,
            notes: saved.notes,
            isPlaceholder: saved.isPlaceholder,
            hidden: saved.hidden ?? person.hidden ?? false,
            updatedAt: result.updatedAt || person.updatedAt || "",
          });
        }

        const burialError = await saveBurial();
        if (burialError) {
          setError(burialError);
          return;
        }
        // Confirmation lives in the save bar, not the panel header: the
        // bar is by definition on screen when you press its button, and
        // two "saved" badges for one click reads as a glitch.
        explanation.reset();
        setSavedFlash(true);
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
          {/* The four name fields sync both ways, but only while the
              full name and the parts say the same thing (or the parts
              are still empty). Editing a part used to recompose the
              full name unconditionally — which silently deleted every
              voornaam that existed only in the full name (grandpa's
              "Dirk Jacobus van der Laan" report). A row whose full
              name deliberately differs — HZB imports keep aliases like
              "van Boetbergen (Boet)" in the surname — is never
              auto-rewritten from either side. */}
          <Field label={t("fullName")}>
            <input
              required={!form.isPlaceholder}
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                const partsEmpty =
                  !form.firstName.trim() && !form.middleName.trim() && !form.surname.trim();
                if (partsEmpty || nameMatchesParts(form.name, form)) {
                  setForm({ ...form, name, ...splitFullName(name) });
                } else {
                  setForm({ ...form, name });
                }
              }}
              className={inputCls}
            />
          </Field>
          <Field label={t("firstName")}>
            <input
              value={form.firstName}
              onChange={(e) => {
                const next = { ...form, firstName: e.target.value };
                if (nameMatchesParts(form.name, form)) next.name = composeFullName(next);
                setForm(next);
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
                  const next = { ...form, middleName: e.target.value };
                  if (nameMatchesParts(form.name, form)) next.name = composeFullName(next);
                  setForm(next);
                }}
                className={inputCls}
              />
            </Field>
            <Field label={t("surname")}>
              <input
                value={form.surname}
                onChange={(e) => {
                  const next = { ...form, surname: e.target.value };
                  if (nameMatchesParts(form.name, form)) next.name = composeFullName(next);
                  setForm(next);
                }}
                className={inputCls}
              />
            </Field>
          </div>
          {/* Out-of-sync is a legitimate long-lived state (aliases,
              roepnamen, source spellings) — say so instead of leaving
              the editor to wonder why the fields stopped following
              each other. */}
          {!nameMatchesParts(form.name, form) &&
          (form.firstName.trim() || form.middleName.trim() || form.surname.trim()) ? (
            <p className="text-[11px] leading-snug text-neutral-500">
              {t("nameSyncHint")}
            </p>
          ) : null}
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
        <SectionHeader>{t("familyStory")}</SectionHeader>
        <p className="mb-3 text-sm text-neutral-600">{t("storyHelp")}</p>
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

      {/* This section's own Save, covering the fields it writes — the
          person columns plus the burial/cremation event. Life events,
          medical and relations each carry their own, so a change is
          always committed where it was made.

          It sticks to the bottom edge of the panel for as long as those
          fields are on screen. The person form is taller than the
          drawer, so an action row parked at its end meant scrolling
          past privacy controls to find out whether a name change had
          been saved. Once you scroll into Life events the bar releases
          with the rest of the form — from there on, those sections'
          own Save buttons are the ones that apply. */}
      <div className="px-4"><ExplanationField value={explanation.text} onChange={explanation.setText} disabled={pending}/></div>
      <div className="sticky bottom-0 z-10 space-y-2 border-t border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur-sm">
        {error ? <FormError>{error}</FormError> : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={save}
            disabled={!sectionDirty || pending}
            className={btnPrimaryCls}
          >
            {pending ? (
              <Spinner size="xs" tone="white" label={t("saving")} />
            ) : null}
            {pending ? t("saving") : t("save")}
          </button>
          <button
            type="button"
            onClick={revert}
            disabled={!sectionDirty || pending}
            className={btnSecondaryCls}
          >
            {t("undoChanges")}
          </button>
          {/* Status sits where the eye already is — next to the button
              you just pressed — rather than only in the panel header,
              which is a screen away from the fields being edited. */}
          <span className="ml-auto shrink-0" aria-live="polite">
            {pending ? null : sectionDirty ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
                {t("unsavedChanges")}
              </span>
            ) : savedFlash ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-green-700">
                <CheckIcon className="h-3.5 w-3.5" />
                {t("changesSaved")}
              </span>
            ) : null}
          </span>
        </div>
      </div>

      {/* Danger zone, kept below the save bar and visually quarantined
          so "delete this person" is never the nearest button to the
          fields you were just typing in. */}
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
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Track the specific failing avatarPath instead of a boolean so new
  // uploads don't inherit the previous broken state.
  const [brokenPath, setBrokenPath] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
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
    setCropFile(file);
  }

  function uploadCrop(body: Blob) {
    const sourceName = cropFile?.name ?? "profile-photo";
    setCropFile(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.append("file", new File([body], sourceName.replace(/\.[^.]+$/, "") + ".webp", { type: body.type || "image/webp" }));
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
      {/* Real buttons, not underlined text. The links read as hyperlinks
          in a form full of inputs, and their labels were hardcoded
          English inside an otherwise Dutch panel. */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={pending}
          className={btnSecondaryCls}
        >
          {pending ? (
            <Spinner size="xs" tone="neutral" label={t("uploadingPhoto")} />
          ) : null}
          {pending
            ? t("uploadingPhoto")
            : avatarUrl
            ? t("changePhoto")
            : t("addPhoto")}
        </button>
        {/* Deliberately not styled as danger: dropping a portrait is
            undone by uploading another one, and a red button this close
            to the top of the panel pulls the eye away from the fields. */}
        {person.avatarPath && !pending ? (
          <button type="button" onClick={handleRemove} className={btnSecondaryCls}>
            {t("removePhoto")}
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
      {cropFile ? (
        <ProfilePhotoCropDialog
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onCrop={uploadCrop}
        />
      ) : null}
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
        className={`${btnSecondaryCls} mt-2.5`}
      >
        {t("hideFamilyButton")}
      </button>

      <Dialog
        open={open}
        onClose={() => {
          if (!pending) setOpen(false);
        }}
        labelledBy="hide-family-title"
      >
        <div className="p-4 text-sm">
          <div id="hide-family-title" className="mb-2 text-base font-semibold">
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
                className={btnSecondaryCls}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                onClick={runHide}
                disabled={pending || familyCount === 0}
                className={btnPrimaryCls}
              >
                {pending
                  ? t("working")
                  : t("hideFamilyConfirmButton", { count: familyCount })}
              </button>
            </div>
        </div>
      </Dialog>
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
  const explanation = useExplanation();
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

  // Focus the input when the dialog opens (after Dialog's own
  // focus-the-panel effect — the timeout wins the race). Escape/backdrop
  // dismissal is the Dialog's job now; its onClose carries the same
  // !pending guard this effect used to (cancelling mid-delete would
  // leave the UI out of sync).
  useEffect(() => {
    if (!confirming) return;
    const id = window.setTimeout(() => confirmInputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [confirming]);

  function doDelete() {
    if (!namesMatch || pending) return;
    startTransition(async () => {
      setError(null);
      const result = await deletePerson(treeId, personId, explanation.context({personId}));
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
        className={btnDangerCls}
      >
        {t("deleteThisPerson")}
      </button>

      <Dialog
        open={confirming}
        onClose={() => {
          if (!pending) setConfirming(false);
        }}
        labelledBy="delete-person-title"
      >
        <div className="p-4 text-sm">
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
            <ExplanationField value={explanation.text} onChange={explanation.setText} disabled={pending}/>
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
                className={btnSecondaryCls}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                onClick={doDelete}
                disabled={!namesMatch || pending}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pending && <Spinner size="xs" tone="white" label={t("deleting")} />}
                {pending ? t("deleting") : t("yesDelete")}
              </button>
            </div>
        </div>
      </Dialog>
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

// An asked-but-unanswered second-parent question, parked in
// sessionStorage for as long as it stays unanswered. The modal itself
// never auto-dismisses, but it lives in RelationsSection state — so
// anything that remounts the drawer mid-question (a crash higher up,
// Escape, a stray navigation) used to eat it, and a question nobody got
// to answer silently became "this child has one parent". Parking the
// question outside React means the next mount re-asks it instead.
// Candidates are re-derived from the payload on restore, never trusted
// from storage.
interface PendingSecondParent {
  parentId: string;
  childId: string;
}

function pendingSecondParentKey(treeId: string): string {
  return `ft-second-parent:${treeId}`;
}

function readPendingSecondParent(treeId: string): PendingSecondParent | null {
  try {
    const raw = window.sessionStorage.getItem(pendingSecondParentKey(treeId));
    if (!raw) return null;
    const v = JSON.parse(raw) as PendingSecondParent;
    return typeof v?.parentId === "string" && typeof v?.childId === "string"
      ? v
      : null;
  } catch {
    return null;
  }
}

function writePendingSecondParent(treeId: string, v: PendingSecondParent) {
  try {
    window.sessionStorage.setItem(
      pendingSecondParentKey(treeId),
      JSON.stringify(v)
    );
  } catch {
    // Storage unavailable (private mode) — the modal still works, it
    // just can't survive a remount.
  }
}

function clearPendingSecondParent(treeId: string) {
  try {
    window.sessionStorage.removeItem(pendingSecondParentKey(treeId));
  } catch {
    // ignore
  }
}

function RelationsSection({
  treeId,
  person,
  relations,
  allPersons,
  indexes,
  onFocus,
  onPatchRelations,
  onPersonCreated,
  editing,
  restricted,
  onSaved,
}: {
  treeId: string;
  person: TreePerson;
  relations: PersonRelations;
  allPersons: TreePerson[];
  indexes: TreeIndexes;
  onFocus: (id: string) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
  onPersonCreated: (person: TreePerson, relations: TreeRelation[]) => void;
  // Drawer-wide edit mode, replacing this section's own Edit/Done
  // toggle — one switch for the whole panel.
  editing: boolean;
  // Share-link visitor — read-only, no session. Suppresses the parked
  // second-parent question: they could never have asked it, and offering
  // a write to someone whose writes 401 is just a broken button.
  restricted: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const explanation = useExplanation();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [secondParentPrompt, setSecondParentPrompt] = useState<SecondParentPrompt | null>(null);

  // Revive a question that was wiped before anyone answered it
  // (grandpa's report: the modal vanished under him mid-read, and the
  // child stayed linked to one parent). Runs whenever the drawer shows
  // either side of the parked question — the parent it was asked from,
  // or the child it is about. Everything is validated against the
  // current payload: if the answer was recorded some other way in the
  // meantime, the parked question is moot and gets cleared instead.
  useEffect(() => {
    if (restricted || secondParentPrompt) return;
    const stored = readPendingSecondParent(treeId);
    if (!stored) return;
    if (stored.parentId !== person.id && stored.childId !== person.id) {
      // Drawer is on someone unrelated — leave the question parked; it
      // revives when the user is back at either end of it.
      return;
    }
    const child = indexes.personById.get(stored.childId);
    if (!child) return; // possibly a payload still catching up — retry later
    const parentIds = new Set(indexes.parentsOf.get(stored.childId) ?? []);
    if (!parentIds.has(stored.parentId)) {
      // The first parent link is gone — the question no longer makes sense.
      clearPendingSecondParent(treeId);
      return;
    }
    const candidates = (indexes.partnersOf.get(stored.parentId) ?? [])
      .filter((id) => !parentIds.has(id))
      .map((id) => indexes.personById.get(id))
      .filter((p): p is TreePerson => Boolean(p));
    if (candidates.length === 0) {
      // Every partner is already a parent (or gone) — answered elsewhere.
      clearPendingSecondParent(treeId);
      return;
    }
    // Synchronizing React state from an external store (sessionStorage)
    // — the one thing this rule's docs carve out as a legitimate reason
    // to set state in an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSecondParentPrompt({
      childId: stored.childId,
      childName: child.name || t("unnamed"),
      candidates,
      // Never replay the deferred focus jump from a revived question —
      // the create flow it belonged to is long over.
      focusOnResolve: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restricted, secondParentPrompt, person.id, indexes, treeId]);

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
    // Answered — either way, stop re-asking on remount.
    clearPendingSecondParent(treeId);
    const finish = () => {
      if (prompt.focusOnResolve) onFocus(prompt.childId);
    };
    if (!partnerId) {
      finish();
      return;
    }
    startTransition(async () => {
      const result = await addRelation(treeId, prompt.childId, partnerId, "parent_child", explanation.context({child:prompt.childId,partnerId}));
      if (result.ok) {
        onPatchRelations([[prompt.childId, partnerId, 3, null, null, null, null, null]], []);
        finish();
      } else {
        // The user said YES and the write failed — dropping the question
        // here would quietly leave the child with one parent, which is
        // the exact outcome the prompt exists to prevent. Re-ask.
        setError(result.message);
        writePendingSecondParent(treeId, {
          parentId: person.id,
          childId: prompt.childId,
        });
        setSecondParentPrompt(prompt);
      }
    });
  }

  function handleAdd(otherId: string, kind: RelationKind) {
    setError(null);
    startTransition(async () => {
      const result = await addRelation(treeId, person.id, otherId, kind, explanation.context({otherId,kind}));
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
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
      const result = await addRelation(treeId, person.id, otherId, "parent_child", explanation.context({otherId,direction:"parent"}));
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
      onPatchRelations([[person.id, otherId, 3, null, null, null, null, null]], []);
    });
  }

  function handleAddChild(otherId: string) {
    startTransition(async () => {
      setError(null);
      const result = await addRelation(treeId, otherId, person.id, "parent_child", explanation.context({otherId,direction:"child"}));
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
      onPatchRelations([[otherId, person.id, 3, null, null, null, null, null]], []);
      const candidates = candidatePartnersFor(otherId);
      if (candidates.length > 0) {
        const child = allPersons.find((p) => p.id === otherId);
        writePendingSecondParent(treeId, {
          parentId: person.id,
          childId: otherId,
        });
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
      const result = await createPersonAndLink(treeId, person.id, role, { name, gender }, explanation.context({role,name,gender,create:true}));
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
      // The new person exists in the database but in no payload the
      // canvas is holding, and nothing below refetches one: focus moves
      // by pushState, and router.refresh() — which used to sit here —
      // only re-renders the server shell around the client viewer. So
      // the person goes in locally, together with the edge that was
      // just written, or the add appears to have done nothing at all.
      onPersonCreated(createdTreePerson(result.person), [
        createdRelationTuple(role, person.id, result.person.id),
      ]);
      if (role === "child" && relations.partners.length > 0) {
        // Brand-new person has no other parents yet — every partner of
        // `person` is a candidate. Delay the focus jump until the
        // prompt resolves so grandpa sees the question before the
        // drawer switches to the new child.
        writePendingSecondParent(treeId, {
          parentId: person.id,
          childId: result.newPersonId,
        });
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
      const result = await removeRelation(treeId, p1, p2, kind, explanation.context({p1,p2,kind,remove:true}));
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
      onPatchRelations([], [[p1, p2, kindCode(kind), null, null, null, null, null]]);
    });
  }

  // The relation editor: type, marriage date/place, and status.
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
        dirtyFields,
        explanation.context({partnerId,details,dirtyFields})
      );
      if (!result.ok) { setError(result.message); return; }
      explanation.reset();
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
      onSaved();
    });
  }

  return (
    <section className="border-t border-neutral-100 px-4 pt-4 pb-4">
      <SectionHeader>{t("relationsSection")}</SectionHeader>
      {!restricted && <ExplanationField value={explanation.text} onChange={explanation.setText} disabled={pending}/>}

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
      {/* Adding is editing — the pickers stay out of the read-only
          view along with the remove and edit controls. */}
      {editing ? (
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
      ) : null}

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
        onUpdateDetails={editing ? handleUpdateDetails : undefined}
        markPending={pending}
      />
      {editing ? (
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
      ) : null}

      <div className="mt-4" />
      <RelationList
        title={t("childrenLabel", { count: relations.children.length })}
        people={relations.children}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "parent_child", "child") : null}
        disabled={pending}
      />
      {editing ? (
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
      ) : null}

      {!restricted && secondParentPrompt ? (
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
  const cardRef = useRef<HTMLDivElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  // The question must be answered with its own buttons — nothing else
  // may take it down. The drawer's window-level Escape handler closes
  // the whole drawer (unmounting this modal with it), so a capture-phase
  // listener swallows Escape first. Focus moves into the dialog on open:
  // onto YES when there is a single candidate (Enter answers the common
  // case without hunting for the button), onto the card otherwise.
  useEffect(() => {
    (yesRef.current ?? cardRef.current)?.focus();
    const shield = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", shield, true);
    return () => window.removeEventListener("keydown", shield, true);
  }, []);

  return (
    // onClose is deliberately a no-op: the question must be answered
    // with its own buttons — neither Escape nor a backdrop tap may take
    // it down (see the capture-phase Escape shield above).
    <Dialog open onClose={() => {}} labelledBy="second-parent-title">
      <div ref={cardRef} tabIndex={-1} className="p-4 outline-none">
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
              ref={yesRef}
              type="button"
              onClick={() => onPick(single.id)}
              disabled={pending}
              className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1"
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
    </Dialog>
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
// Spelled out, for the drawer. The "tr." / "samenw." abbreviations are
// a concession to the canvas edge labels, which have no room; the
// relations list does, and "Kerkelijk getrouwd" beats "kerk.tr.".
// A relation with no recorded type keeps the historical married
// reading, which is what a marriage date on it implies.
function relationshipTypeText(
  type: PartnerRelationshipType | null,
  t: ReturnType<typeof useT>
): string {
  return type ? relationshipTypeLabel(type, t) : t("relTypeMarried");
}

// Only a marriage can be "divorced". Everything else just ended.
function isMarriageType(type: PartnerRelationshipType | null): boolean {
  return type === null || type === "married" || type === "church_married";
}

function RelationList({
  title,
  people,
  onFocus,
  onRemove,
  disabled,
  marriageByPartnerId,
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
  // Only set for the partners list, and only while the drawer is in edit
  // mode — the full relation editor (type, dates, places, status).
  onUpdateDetails?: (
    partnerId: string,
    details: RelationDetails,
    dirty: RelationDetailField[]
  ) => void;
  markPending?: boolean;
}) {
  const t = useT();
  const [openEditId, setOpenEditId] = useState<string | null>(null);

  function closeForms() {
    setOpenEditId(null);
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
            const endedLabel = isMarriageType(type)
              ? t("relStatusDivorced")
              : t("relStatusEnded");
            const isEditing = openEditId === p.id;
            // A typed relation is worth showing even with no date, so
            // the reader can tell a partnership from a marriage.
            const showTypeLine = !!(marriageDate || marriagePlace || type);
            return (
            <li
              key={p.id}
              className="rounded-md border border-neutral-200 px-2 py-1 text-sm hover:bg-neutral-50"
            >
              {/* Stacked, not one truncated line. Name, marriage and
                  divorce all used to share a single `truncate` row, so
                  in a 360 px drawer a partner showed as "Jan van
                  Rozen 1912 tr. 12-03-19…" and the place, the divorce
                  date and the divorce place were simply never readable.
                  Only the name truncates now; the detail lines wrap. */}
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onFocus(p.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-neutral-900">
                      {p.name || t("unnamed")}
                    </span>
                    {yearOf(p.birth) ? (
                      <span className="shrink-0 text-xs text-neutral-500">
                        {yearOf(p.birth)}
                      </span>
                    ) : null}
                  </span>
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

              {/* Same label-left / value-right shape as the person card.
                  It used to be one dot-separated run — "Gehuwd · 09 aug
                  2003 · Kolobrzeg – Poland" — which states three facts
                  without saying which is which: the reader has to guess
                  that the date is the wedding and not, say, the divorce. */}
              {showTypeLine || marriage?.isEnded ? (
                <dl className="mt-1.5 divide-y divide-neutral-100 border-t border-neutral-100 pt-0.5">
                  {showTypeLine ? (
                    <RelationDetailRow
                      label={t("relTypeLabel")}
                      value={relationshipTypeText(type, t)}
                    />
                  ) : null}
                  {marriageDate ? (
                    <RelationDetailRow
                      label={t("marriageDateLabel")}
                      value={marriageDate}
                    />
                  ) : null}
                  {marriagePlace ? (
                    <RelationDetailRow
                      label={t("marriagePlaceLabel")}
                      value={marriagePlace}
                    />
                  ) : null}
                  {marriage?.isEnded ? (
                    <RelationDetailRow
                      label={t("relStatusLabel")}
                      value={endedLabel}
                    />
                  ) : null}
                  {marriage?.isEnded && endedDate ? (
                    <RelationDetailRow
                      label={
                        isMarriageType(type)
                          ? t("divorceDateLabel")
                          : t("endDateLabel")
                      }
                      value={endedDate}
                    />
                  ) : null}
                  {marriage?.isEnded && marriage.endPlace ? (
                    <RelationDetailRow
                      label={
                        isMarriageType(type)
                          ? t("divorcePlaceLabel")
                          : t("endPlaceLabel")
                      }
                      value={marriage.endPlace}
                    />
                  ) : null}
                </dl>
              ) : null}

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
              ) : onUpdateDetails ? (
                // One button. Marking a divorce used to be a second
                // button with its own cut-down form beside it; the
                // editor's Status dropdown now covers that, and at 360 px
                // the two long labels wrapped onto separate lines and
                // read as a stack of slabs.
                <div className="mt-1.5">
                  <RelationActionButton
                    icon={<PencilIcon className="h-3 w-3" />}
                    label={t("edit")}
                    title={t("editRelation")}
                    disabled={markPending}
                    onClick={() => {
                      closeForms();
                      setOpenEditId(p.id);
                    }}
                  />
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

// One labelled fact inside a card. Mirrors the person card's Row, with
// the padding pulled in because it sits inside a list item that already
// has its own. Shared with MedicalSection: a relation and a condition
// are both "a title with a few labelled facts under it", and they only
// read as one pattern if they render through the same row.
export function RelationDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="shrink-0 text-xs text-neutral-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-xs text-neutral-800">
        <LinkedNotes text={value} />
      </dd>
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
          className={btnPrimaryCls}
        >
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
        {dirty.length > 0 && !pending ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
            {t("unsavedChanges")}
          </span>
        ) : null}
      </div>
    </form>
  );
}

// Haza-Data's INLEVEN flag is unreliable — in the demo data many
// still-living people have it set to "N" (not alive) because it was
// never updated from the default. Only trust a "Deceased" reading when
// we have a second signal: a known death date in the raw Haza column.
// The user can always set it explicitly via the edit form.

// text-base below md: anything under 16px makes iOS Safari zoom the whole
// page when the field is focused. globals.css carries a belt-and-braces
// rule for the same thing; this keeps the intent visible at the source.
export const inputCls =
  "w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-base md:text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";

// Every action in this panel draws from these three. Before, each form
// carried its own hand-rolled variant — different heights, radii and
// disabled treatments sitting one under the other in a 360 px column,
// which is what made the sidebar read as unfinished.
//
// Disabled keeps the fill and drops to 40% opacity rather than swapping
// in a flat grey: a greyed-out slab with white-on-grey text reads as
// broken, an opacity fade reads as "not yet".
export const btnPrimaryCls =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-neutral-900 px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none";

export const btnSecondaryCls =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 shadow-sm transition-colors hover:bg-neutral-50 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none";

export const btnDangerCls =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-red-300 bg-white px-3 text-xs font-medium text-red-600 shadow-sm transition-colors hover:border-red-400 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-200 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none";

/** Inline error note, styled the same wherever a save can fail. */
export function FormError({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] leading-snug text-red-800"
    >
      {children}
    </div>
  );
}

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
