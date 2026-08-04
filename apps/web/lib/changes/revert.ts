// "git revert" for a person edit.
//
// The change log already stores both sides of every person-field diff
// ({"nickname": {"o": "", "n": "Jantje"}}), so undoing a save is a matter
// of feeding the `o` values back through the ordinary drawer write path
// — not a new write path with its own rules. Everything in this file is
// pure so the button and the route can agree on what is revertible
// without either trusting the other.
//
// What is NOT revertible, and why:
//   notes, avatar_path  — logged as {"changed": true} with no old value
//                         (marker_cols, 0047). There is nothing to
//                         restore, so a revert deliberately leaves them
//                         alone rather than blanking them.
//   hidden              — never logged at all (skip_cols, 0047:235). A
//                         revert must never be a privacy change.
//   privacy             — the legacy 0001 column IS logged (it is not in
//                         skip_cols), but nothing in the app writes it
//                         and PersonEdits has no field for it, so it
//                         falls through to unmapped below.
//   clipped values      — change_log_clip (0047:132-143) truncates
//                         strings over 200 chars. places allow 500 and
//                         the HZB importer writes them verbatim, so a
//                         long place name reaches the log already cut.
//                         Restoring the cut version would silently
//                         shorten real data; that field is dropped.
//   anything unmapped   — a column added by a later migration falls
//                         through to "not revertible" rather than being
//                         guessed at.
//
// Precision loss, documented once: reverting a date writes the decoded
// ISO value back into *_date_raw. decode_haza_date passes ISO straight
// through (0036), so the decoded column round-trips exactly — but a
// person imported from Haza with a packed raw form ("32922434") loses
// that packing on the field the revert touches. Untouched dates keep
// their raw value verbatim; see the passthrough rule in spliceRevert.

import type { z } from "zod";
import type { PersonEditsSchema } from "@/lib/validation/schemas";

/**
 * Structurally identical to PersonEdits in
 * app/t/[treeId]/tree/[personId]/actions.ts, taken from the schema that
 * updatePerson validates against rather than from the action module —
 * this file is imported by a client component, and "use server" modules
 * are not.
 */
export type PersonEditValues = z.infer<typeof PersonEditsSchema>;

/**
 * change_log key → PersonEdits key. The log speaks Postgres columns
 * (snake_case, place ids already resolved to names, dates already
 * decoded); the write path speaks the drawer's form fields.
 */
const FIELD_MAP = {
  name: "name",
  first_name: "firstName",
  middle_name: "middleName",
  surname: "surname",
  nickname: "nickname",
  gender: "gender",
  // The log stores the DECODED date; the drawer's field is the raw one.
  // Writing ISO into raw is safe — see the header note.
  birth_date: "birthDateRaw",
  death_date: "deathDateRaw",
  // Places are logged as names (change_log_place_name, 0047); the write
  // path re-resolves a name to an id via resolveOrCreatePlace. That is
  // name-exact, not row-exact — but since 0052 a name identifies exactly
  // one row per tree, so the only remaining ambiguity is between spellings
  // that differ in case, which resolve to the oldest. Either way the
  // revert lands where a manual drawer save would.
  birth_place: "birthPlace",
  death_place: "deathPlace",
  alive: "alive",
  is_placeholder: "isPlaceholder",
} as const satisfies Record<string, keyof PersonEditValues>;

export type RevertibleLogKey = keyof typeof FIELD_MAP;

export const REVERTIBLE_PERSON_FIELDS: Readonly<
  Record<RevertibleLogKey, keyof PersonEditValues>
> = FIELD_MAP;

/**
 * Derived rather than listed: a string column added to FIELD_MAP and
 * forgotten here would fall through acceptableOldValue's final `return
 * false` and become silently non-revertible, with no type error to say so.
 */
const NON_STRING_KEYS = new Set<RevertibleLogKey>([
  "gender",
  "alive",
  "is_placeholder",
]);

const STRING_KEYS = new Set<RevertibleLogKey>(
  (Object.keys(FIELD_MAP) as RevertibleLogKey[]).filter(
    (key) => !NON_STRING_KEYS.has(key)
  )
);

const PLACE_KEYS = new Set<RevertibleLogKey>(["birth_place", "death_place"]);

/** Current person row as the revert path needs it, straight from `persons`. */
export interface PersonRevertSource {
  name: string | null;
  first_name: string | null;
  middle_name: string | null;
  surname: string | null;
  nickname: string | null;
  gender: string | null;
  /** Raw forms are what a revert must NOT clobber when the field wasn't touched. */
  birth_date_raw: string | null;
  death_date_raw: string | null;
  /** Decoded forms are what the log compares against. */
  birth_date: string | null;
  death_date: string | null;
  alive: boolean | null;
  notes: string | null;
  is_placeholder: boolean | null;
}

/** Place names, resolved from the person's current *_place_id columns. */
export interface PersonPlaceNames {
  birthPlace: string | null;
  deathPlace: string | null;
}

interface DiffEntry {
  o?: unknown;
  n?: unknown;
  changed?: boolean;
}

function entries(changes: unknown): Array<[string, DiffEntry]> {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) return [];
  return Object.entries(changes as Record<string, DiffEntry>);
}

function isRevertibleKey(key: string): key is RevertibleLogKey {
  return Object.prototype.hasOwnProperty.call(FIELD_MAP, key);
}

/** change_log_clip's threshold (0047:132-143). */
const CLIP_LIMIT = 200;

/**
 * Did the log store a truncated version of this value?
 *
 * change_log_clip cuts at 200 and appends an ellipsis, so anything the
 * log holds at exactly 201 characters ending in "…" is a value we do not
 * actually know. Restoring one would shorten real data, and comparing
 * one against the live column would report a conflict that isn't there —
 * both are wrong, so the field is simply not revertible.
 *
 * A genuine 201-character value ending in an ellipsis is indistinguishable
 * from a clipped one, and would itself have been clipped anyway, so
 * treating the ambiguous case as clipped is the safe direction.
 */
function isClipped(v: unknown): boolean {
  return typeof v === "string" && v.length === CLIP_LIMIT + 1 && v.endsWith("…");
}

/**
 * Does this diff entry carry an old value of a type the write path can
 * actually accept? Anything else — a marker, a missing `o`, a gender the
 * enum doesn't know, a clipped string — is treated as not revertible
 * rather than coerced, so a malformed or lossy log row can never produce
 * a garbage write.
 */
function acceptableOldValue(key: RevertibleLogKey, entry: DiffEntry): boolean {
  if (!entry || typeof entry !== "object") return false;
  if (entry.changed === true) return false;
  if (!Object.prototype.hasOwnProperty.call(entry, "o")) return false;
  // Both sides matter: `o` is what would be written, `n` is what the
  // conflict check compares the live value against.
  if (isClipped(entry.o) || isClipped(entry.n)) return false;

  // 0047:361-367 keeps a place entry whose two ids BOTH failed to resolve
  // to a name, on the grounds that dropping it would hide the only diff
  // on the row. That entry means "this changed and we can't say what
  // to" — replaying it as `o: null` would null a live place FK, so it is
  // the one shape that must never be treated as "it was empty".
  if (PLACE_KEYS.has(key) && entry.o === null && entry.n === null) return false;

  const o = entry.o;
  if (STRING_KEYS.has(key)) return o === null || typeof o === "string";
  if (key === "gender") return o === "M" || o === "V" || o === "X";
  if (key === "alive") return o === null || typeof o === "boolean";
  if (key === "is_placeholder") return typeof o === "boolean";
  return false;
}

/**
 * The log keys in this diff that a revert can actually restore, in the
 * diff's own order. Shared by the button (to decide whether to render)
 * and the route (to decide whether to write) — one definition, so the
 * two can't drift into offering something the server then refuses.
 */
export function revertibleKeys(changes: unknown): RevertibleLogKey[] {
  return entries(changes)
    .filter(
      ([key, entry]) => isRevertibleKey(key) && acceptableOldValue(key, entry)
    )
    .map(([key]) => key as RevertibleLogKey);
}

function str(v: string | null | undefined): string {
  return v ?? "";
}

function asGender(v: string | null): PersonEditValues["gender"] {
  return v === "M" || v === "V" ? v : "X";
}

/**
 * Build the complete edit payload for a revert.
 *
 * PersonEditsSchema requires every field, and updatePerson writes the
 * whole row — so this is "current values, with the reverted fields
 * swapped back", never a partial patch.
 *
 * Passthrough rule for the fields the diff didn't touch:
 *   dates  → the current *_raw value, never the decoded twin, so an
 *            imported person's packed Haza encoding survives a revert of
 *            some unrelated field.
 *   places → the current place NAME, which is exactly what a manual
 *            drawer save sends.
 *   notes  → carried through untouched; the log never held its old value.
 *   hidden → omitted entirely. It's the schema's only optional field, and
 *            updatePerson re-checks can_manage_privacy before writing it.
 */
export function spliceRevert(
  current: PersonRevertSource,
  places: PersonPlaceNames,
  changes: unknown
): PersonEditValues {
  const edits: PersonEditValues = {
    name: str(current.name),
    firstName: str(current.first_name),
    middleName: str(current.middle_name),
    surname: str(current.surname),
    nickname: str(current.nickname),
    gender: asGender(current.gender),
    birthDateRaw: str(current.birth_date_raw),
    deathDateRaw: str(current.death_date_raw),
    birthPlace: str(places.birthPlace),
    deathPlace: str(places.deathPlace),
    alive: current.alive ?? null,
    notes: str(current.notes),
    isPlaceholder: current.is_placeholder ?? false,
  };

  const diff = Object.fromEntries(entries(changes));
  for (const key of revertibleKeys(changes)) {
    const o = (diff[key] as DiffEntry).o;
    switch (key) {
      case "gender":
        edits.gender = o as PersonEditValues["gender"];
        break;
      case "alive":
        edits.alive = o as boolean | null;
        break;
      case "is_placeholder":
        edits.isPlaceholder = o as boolean;
        break;
      default:
        // Every remaining key maps to a string field; acceptableOldValue
        // has already ruled out anything that isn't string-or-null.
        edits[FIELD_MAP[key] as
          | "name"
          | "firstName"
          | "middleName"
          | "surname"
          | "nickname"
          | "birthDateRaw"
          | "deathDateRaw"
          | "birthPlace"
          | "deathPlace"] = str(o as string | null);
    }
  }

  return edits;
}

/**
 * Fields the write path will overrule no matter what the diff says.
 *
 * Exactly one today: a death date always means deceased. updatePerson
 * forces `alive = false` whenever a death date is present (actions.ts:
 * 83-84), and the 0036 BEFORE trigger enforces the same rule underneath
 * it. So reverting an `alive → true` on someone who still has a death
 * date changes nothing — and because the resulting diff is empty, the
 * 0047 trigger suppresses the log row too, leaving no trace that the
 * undo was even attempted.
 *
 * Reporting that as a success is the one outcome worth refusing: the
 * reader is told their edit was undone and it wasn't. The caller decides
 * whether that means "refuse the whole revert" (nothing else to do) or
 * "do the rest and say so".
 *
 * The alternative — clearing the death date to let `alive` through —
 * would delete a fact nobody asked to remove, and is not on the table.
 */
export function overruledByInvariants(
  edits: PersonEditValues
): RevertibleLogKey[] {
  return edits.alive === true && edits.deathDateRaw.trim() !== ""
    ? ["alive"]
    : [];
}

/** The current value of a log key, in the same shape the log stores it. */
function currentValue(
  key: RevertibleLogKey,
  current: PersonRevertSource,
  places: PersonPlaceNames
): unknown {
  switch (key) {
    case "name": return current.name;
    case "first_name": return current.first_name;
    case "middle_name": return current.middle_name;
    case "surname": return current.surname;
    case "nickname": return current.nickname;
    case "gender": return current.gender;
    // Compared decoded, because that is what the log holds — the raw
    // column is deliberately never logged (0047 skips %_raw).
    case "birth_date": return current.birth_date;
    case "death_date": return current.death_date;
    case "birth_place": return places.birthPlace;
    case "death_place": return places.deathPlace;
    case "alive": return current.alive;
    case "is_placeholder": return current.is_placeholder;
  }
}

function sameValue(key: RevertibleLogKey, a: unknown, b: unknown): boolean {
  if (key === "alive") {
    // Tri-state: null ("unknown") is a real answer, not a missing one.
    return (a ?? null) === (b ?? null);
  }
  if (key === "is_placeholder") return Boolean(a) === Boolean(b);
  if (key === "birth_place" || key === "death_place") {
    // Case-sensitive, despite resolution being case-insensitive, and the
    // change log is why. The trigger compares the place *id* and drops the
    // entry when both ids resolve to the same name — so a logged change
    // from "Amsterdam" to "amsterdam" can only mean two distinct rows
    // spelled differently. Folding case here would call that edit already
    // undone and the Undo button would never work on it.
    return str(a as string | null).trim() === str(b as string | null).trim();
  }
  // Everything else is text where the write path trims and an absent
  // value reaches the DB as NULL, so "" and null must compare equal.
  return str(a as string | null).trim() === str(b as string | null).trim();
}

/**
 * Fields whose current value no longer matches what this change set them
 * to — i.e. someone edited them again afterwards.
 *
 * git refuses a revert whose context has moved, and so does this: silently
 * restoring an old value over a newer one is exactly the kind of quiet
 * data loss the history feature exists to prevent. Returns log keys, so
 * the caller can name them with fieldLabel().
 */
export function revertConflicts(
  current: PersonRevertSource,
  places: PersonPlaceNames,
  changes: unknown
): RevertibleLogKey[] {
  const diff = Object.fromEntries(entries(changes));
  return revertibleKeys(changes).filter((key) => {
    const live = currentValue(key, current, places);
    const entry = diff[key] as DiffEntry;
    // A → B → A is not a competing edit: the field is already sitting
    // exactly where the revert would put it. Only a value that matches
    // neither end of the diff means somebody has moved on.
    if (sameValue(key, live, entry.o)) return false;
    return !sameValue(key, live, entry.n);
  });
}

/**
 * Fields that are already back at their old value — because the change
 * was undone earlier, or edited back by hand.
 *
 * When this covers every revertible field there is nothing left to do,
 * and saying "undone" would be a second lie on top of a no-op write.
 */
export function alreadyReverted(
  current: PersonRevertSource,
  places: PersonPlaceNames,
  changes: unknown
): RevertibleLogKey[] {
  const diff = Object.fromEntries(entries(changes));
  return revertibleKeys(changes).filter((key) =>
    sameValue(key, currentValue(key, current, places), (diff[key] as DiffEntry).o)
  );
}
