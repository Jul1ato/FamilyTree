"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { TreePerson, TreeRelation } from "@/lib/tree/types";
import {
  addRelation,
  createPersonAndLink,
  deletePerson,
  deletePersonAvatar,
  removeRelation,
  updatePerson,
  uploadPersonAvatar,
  type PersonEdits,
  type RelationKind,
  type UpdatePersonResult,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import { PersonPicker } from "./PersonPicker";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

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
  onFocus: (id: string) => void;
  onClose: () => void;
  onPatchPerson: (updated: TreePerson) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
}

export function PersonDrawer({
  treeId,
  person,
  relations,
  allPersons,
  onFocus,
  onClose,
  onPatchPerson,
  onPatchRelations,
}: Props) {
  const [editing, setEditing] = useState(false);

  // Reset edit mode whenever the focused person changes.
  useEffect(() => {
    setEditing(false);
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

  if (!person) return null;

  return (
    <aside className="flex h-full w-[360px] shrink-0 flex-col border-l border-neutral-200 bg-white">
      <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <div>
          <div className="text-base font-semibold">
            {person.name || "(unnamed)"}
          </div>
          <div className="text-xs text-neutral-500">
            {person.gender === "M" ? "Male" : person.gender === "V" ? "Female" : "Unknown"}
            {person.nickname ? ` · “${person.nickname}”` : null}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
        >
          ✕
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {editing ? (
          <EditForm
            treeId={treeId}
            person={person}
            onCancel={() => setEditing(false)}
            onSaved={() => setEditing(false)}
            onPatchPerson={onPatchPerson}
          />
        ) : (
          <ReadView person={person} onEdit={() => setEditing(true)} />
        )}
        <RelationsSection
          treeId={treeId}
          person={person}
          relations={relations}
          allPersons={allPersons}
          onFocus={onFocus}
          onPatchRelations={onPatchRelations}
        />
      </div>
    </aside>
  );
}

function ReadView({ person, onEdit }: { person: TreePerson; onEdit: () => void }) {
  const avatarUrl = person.avatarPath
    ? `${SUPABASE_URL}/storage/v1/object/public/person-avatars/${person.avatarPath}`
    : null;

  return (
    <div className="space-y-4 p-4 text-sm">
      {avatarUrl ? (
        <div className="flex justify-center pb-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={avatarUrl}
            alt={person.name || "avatar"}
            className="h-24 w-24 rounded-full object-cover border border-neutral-200 shadow-sm"
          />
        </div>
      ) : null}
      <Row label="Full name" value={person.name} />
      <div className="grid grid-cols-3 gap-2">
        <Row label="First" value={person.firstName} small />
        <Row label="Middle" value={person.middleName} small />
        <Row label="Surname" value={person.surname} small />
      </div>
      <Row label="Nickname" value={person.nickname} />
      <div className="grid grid-cols-2 gap-2">
        <Row label="Birth" value={person.birth ?? ""} small />
        <Row label="Death" value={person.death ?? ""} small />
      </div>
      <Row
        label="Status"
        value={statusLabel(person)}
      />
      <Row label="Notes" value={person.notes} multiline />
      {person.isPlaceholder ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
          Flagged as N.N. placeholder — hidden from the visual tree.
        </div>
      ) : null}
      <button
        type="button"
        onClick={onEdit}
        className="w-full rounded bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800"
      >
        Edit
      </button>
    </div>
  );
}

function Row({
  label,
  value,
  small,
  multiline,
}: {
  label: string;
  value: string;
  small?: boolean;
  multiline?: boolean;
}) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">
        {label}
      </div>
      <div
        className={[
          small ? "text-sm" : "text-sm",
          multiline ? "whitespace-pre-wrap" : "truncate",
          !value ? "text-neutral-400" : "",
        ].join(" ")}
      >
        {value || "—"}
      </div>
    </div>
  );
}

function EditForm({
  treeId,
  person,
  onCancel,
  onSaved,
  onPatchPerson,
}: {
  treeId: string;
  person: TreePerson;
  onCancel: () => void;
  onSaved: () => void;
  onPatchPerson: (updated: TreePerson) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const initial: PersonEdits = {
    name: person.name,
    firstName: person.firstName,
    middleName: person.middleName,
    surname: person.surname,
    nickname: person.nickname,
    gender: person.gender,
    birthDateRaw: person.birthRaw ?? "",
    deathDateRaw: person.deathRaw ?? "",
    alive: person.alive,
    notes: person.notes,
    isPlaceholder: person.isPlaceholder,
  };
  const [form, setForm] = useState<PersonEdits>(initial);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  function save() {
    setError(null);
    startTransition(async () => {
      const result: UpdatePersonResult = await updatePerson(
        treeId,
        person.id,
        person.updatedAt,
        form
      );
      if (result.ok) {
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
          deathRaw: form.deathDateRaw.trim() || null,
          death: parsableDate(form.deathDateRaw),
          alive: form.alive,
          notes: form.notes,
          isPlaceholder: form.isPlaceholder,
          updatedAt: result.updatedAt,
        });
        onSaved();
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
      className="space-y-3 p-4 text-sm"
    >
      <AvatarUpload treeId={treeId} person={person} onPatchPerson={onPatchPerson} />

      <Field label="Full name">
        <input
          required={!form.isPlaceholder}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className={inputCls}
        />
      </Field>
      <div className="grid grid-cols-3 gap-2">
        <Field label="First">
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
        <Field label="Middle">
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
        <Field label="Surname">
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
      <Field label="Nickname">
        <input
          value={form.nickname}
          onChange={(e) => setForm({ ...form, nickname: e.target.value })}
          className={inputCls}
        />
      </Field>
      <Field label="Gender">
        <select
          value={form.gender}
          onChange={(e) => setForm({ ...form, gender: e.target.value as "M" | "V" | "X" })}
          className={inputCls}
        >
          <option value="M">Male</option>
          <option value="V">Female</option>
          <option value="X">Unknown / non-binary</option>
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Birth">
          <input
            value={form.birthDateRaw}
            onChange={(e) => setForm({ ...form, birthDateRaw: e.target.value })}
            placeholder="e.g. 1823 or 12-03-1823"
            className={inputCls}
          />
        </Field>
        <Field label="Death">
          <input
            value={form.deathDateRaw}
            onChange={(e) => setForm({ ...form, deathDateRaw: e.target.value })}
            placeholder="e.g. 1889 or 04-07-1889"
            className={inputCls}
          />
        </Field>
      </div>
      <Field label="Status">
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
          <option value="">Unknown</option>
          <option value="alive">Living</option>
          <option value="deceased">Deceased</option>
        </select>
      </Field>
      <Field label="Notes">
        <textarea
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          rows={4}
          className={inputCls}
        />
      </Field>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={form.isPlaceholder}
          onChange={(e) => setForm({ ...form, isPlaceholder: e.target.checked })}
        />
        Placeholder (N.N.) — hidden from the visual tree
      </label>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={!dirty || pending}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {pending ? "Updating…" : "Update"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded border border-neutral-300 px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-50"
        >
          Cancel
        </button>
      </div>

      <DeletePersonButton
        treeId={treeId}
        personId={person.id}
        personName={person.name}
      />

      <div className="pt-3 text-[10px] text-neutral-400">
        updated {person.updatedAt.slice(0, 19).replace("T", " ")} UTC
      </div>
    </form>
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
  const inputRef = useRef<HTMLInputElement>(null);

  const avatarUrl = person.avatarPath
    ? `${SUPABASE_URL}/storage/v1/object/public/person-avatars/${person.avatarPath}`
    : null;

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const fd = new FormData();
    fd.append("file", file);
    e.target.value = "";
    startTransition(async () => {
      const result = await uploadPersonAvatar(treeId, person.id, fd);
      if (result.ok) {
        onPatchPerson({ ...person, avatarPath: result.avatarPath });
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
        onPatchPerson({ ...person, avatarPath: null });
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
          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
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
        {avatarUrl && !pending ? (
          <button
            type="button"
            onClick={handleRemove}
            className="text-xs text-red-500 underline hover:text-red-700"
          >
            Remove
          </button>
        ) : null}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFile}
        className="hidden"
      />
      {error ? <div className="text-xs text-red-700">{error}</div> : null}
    </div>
  );
}

function Field({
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
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function doDelete() {
    startTransition(async () => {
      setError(null);
      const result = await deletePerson(treeId, personId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // Jump back to the tree default (first/most-connected person)
      // — the route redirects automatically if we push /t/{treeId}/tree.
      router.push(`/t/${treeId}/tree`);
      router.refresh();
    });
  }

  return (
    <div className="mt-6 border-t border-dashed border-red-200 pt-3">
      {!confirming ? (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="text-xs font-medium text-red-600 underline hover:text-red-700"
        >
          Delete this person
        </button>
      ) : (
        <div className="space-y-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-900">
          <div>
            Permanently delete <strong>{personName || "(unnamed)"}</strong>?
            <br />
            <br />
            Their edges in the tree are removed (links to their parents,
            partner, and children). The connected <em>people themselves are
            kept</em>. Relatives whose only link was this person may become
            unreachable from the current view — find them via the search
            box and reconnect them if needed. This cannot be undone.
          </div>
          {error ? <div className="text-red-700">{error}</div> : null}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={doDelete}
              disabled={pending}
              className="rounded bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
            >
              {pending ? "Deleting…" : "Yes, delete"}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setError(null);
              }}
              disabled={pending}
              className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RelationsSection({
  treeId,
  person,
  relations,
  allPersons,
  onFocus,
  onPatchRelations,
}: {
  treeId: string;
  person: TreePerson;
  relations: PersonRelations;
  allPersons: TreePerson[];
  onFocus: (id: string) => void;
  onPatchRelations: (add: TreeRelation[], remove: TreeRelation[]) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  // Collect the ids we must NOT offer in any picker: the person
  // themselves + already-related people (by kind). Cuts confusion and
  // prevents a lot of server round-trips to the dupe check.
  const alreadyRelatedIds = new Set<string>([
    person.id,
    ...relations.parents.map((p) => p.id),
    ...relations.partners.map((p) => p.id),
    ...relations.children.map((p) => p.id),
  ]);

  function handleAdd(otherId: string, kind: RelationKind) {
    setError(null);
    startTransition(async () => {
      const result = await addRelation(treeId, person.id, otherId, kind);
      if (!result.ok) { setError(result.message); return; }
      // partner is symmetric — canonicalize the same way the server does.
      let p1 = person.id, p2 = otherId;
      if (kind === "partner" && p1 > p2) [p1, p2] = [p2, p1];
      onPatchRelations([[p1, p2, kindCode(kind)]], []);
    });
  }

  function handleAddParent(otherId: string) {
    startTransition(async () => {
      setError(null);
      const result = await addRelation(treeId, person.id, otherId, "parent_child");
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations([[person.id, otherId, 3]], []);
    });
  }

  function handleAddChild(otherId: string) {
    startTransition(async () => {
      setError(null);
      const result = await addRelation(treeId, otherId, person.id, "parent_child");
      if (!result.ok) { setError(result.message); return; }
      onPatchRelations([[otherId, person.id, 3]], []);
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
      // The new person isn't in localPayload yet — refresh to get it, then focus it.
      router.refresh();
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
      onPatchRelations([], [[p1, p2, kindCode(kind)]]);
    });
  }

  return (
    <section className="border-t border-neutral-200 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Relations</h3>
        <button
          type="button"
          onClick={() => {
            setEditing((v) => !v);
            setError(null);
          }}
          className="text-xs text-neutral-600 underline hover:text-neutral-900"
        >
          {editing ? "Done" : "Edit"}
        </button>
      </div>

      {error ? (
        <div className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      <RelationList
        title="Parents"
        people={relations.parents}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "parent_child", "parent") : null}
        disabled={pending}
      />
      {editing ? (
        <div className="mt-2">
          <PersonPicker
            persons={allPersons}
            excludeIds={alreadyRelatedIds}
            onPick={handleAddParent}
            onCreate={(name, gender) => handleCreate("parent", name, gender)}
            placeholder="Add parent…"
            disabled={pending}
          />
        </div>
      ) : null}

      <div className="mt-4" />
      <RelationList
        title="Partners"
        people={relations.partners}
        onFocus={onFocus}
        onRemove={editing ? (id) => handleRemove(id, "partner", "partner") : null}
        disabled={pending}
      />
      {editing ? (
        <div className="mt-2">
          <PersonPicker
            persons={allPersons}
            excludeIds={alreadyRelatedIds}
            onPick={(id) => handleAdd(id, "partner")}
            onCreate={(name, gender) => handleCreate("partner", name, gender)}
            placeholder="Add partner…"
            disabled={pending}
          />
        </div>
      ) : null}

      <div className="mt-4" />
      <RelationList
        title={`Children (${relations.children.length})`}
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
            placeholder="Add child…"
            disabled={pending}
          />
        </div>
      ) : null}
    </section>
  );
}

function RelationList({
  title,
  people,
  onFocus,
  onRemove,
  disabled,
}: {
  title: string;
  people: TreePerson[];
  onFocus: (id: string) => void;
  onRemove: ((id: string) => void) | null;
  disabled?: boolean;
}) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
        {title}
      </div>
      {people.length === 0 ? (
        <div className="text-xs text-neutral-400">None</div>
      ) : (
        <ul className="space-y-1">
          {people.map((p) => (
            <li
              key={p.id}
              className="group flex items-center justify-between rounded border border-neutral-200 px-2 py-1 text-sm hover:bg-neutral-50"
            >
              <button
                type="button"
                onClick={() => onFocus(p.id)}
                className="flex-1 truncate text-left"
              >
                {p.name || "(unnamed)"}
                {p.birth ? (
                  <span className="ml-2 text-xs text-neutral-500">{p.birth}</span>
                ) : null}
              </button>
              {onRemove ? (
                <button
                  type="button"
                  onClick={() => onRemove(p.id)}
                  disabled={disabled}
                  aria-label={`Remove ${p.name}`}
                  className="ml-2 rounded px-1 text-xs text-neutral-400 opacity-0 hover:text-red-600 group-hover:opacity-100 disabled:cursor-not-allowed"
                >
                  ✕
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Haza-Data's INLEVEN flag is unreliable — in the demo data many
// still-living people have it set to "N" (not alive) because it was
// never updated from the default. Only trust a "Deceased" reading when
// we have a second signal: a known death date in the raw Haza column.
// The user can always set it explicitly via the edit form.
function statusLabel(person: TreePerson): string {
  if (person.alive === true) return "Living";
  const hasDeathEvidence = !!(person.death || person.deathRaw);
  if (person.alive === false && hasDeathEvidence) return "Deceased";
  return "Unknown";
}

const inputCls =
  "w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm outline-none focus:border-neutral-600";

// Returns a displayable date string if it looks like a real date, else null.
// Mirrors the same logic in lib/tree/fetch.ts.
function parsableDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}$/.test(s)) return s;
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
