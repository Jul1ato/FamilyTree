// Translating a change_log diff into something a family member can read.
//
// The trigger in migration 0047 stores raw column names and raw values
// ({"nickname": {"o": "", "n": "Jantje"}}). Everything that turns those
// into "Nickname: — → Jantje" lives here, so the feed component stays
// about layout.
//
// Place columns arrive with the "_id" already stripped and the uuid
// already resolved to a name — see change_log_place_name in 0047.

import type { TranslationFn, TranslationKey } from "@/lib/i18n/translations";

/** Rendered in place of an absent value on either side of a diff. */
export const EMPTY_VALUE = "—";

// Column → existing drawer label key. Reusing the drawer's own labels
// keeps the feed and the edit form speaking the same words; a field the
// user just edited reads back with the caption they saw above the input.
const FIELD_LABEL_KEYS: Record<string, TranslationKey> = {
  // Structural columns first — FIELD_ORDER below is this object's key
  // order, and re-parenting a child or changing a relationship's type
  // outranks a spelling fix in the same save. Only ever present on an
  // UPDATE; see the structural_cols note in migration 0047.
  kind: "fieldKind",
  person1_id: "fieldPersonOne",
  person2_id: "fieldPersonTwo",
  person_id: "fieldLinkedPerson",
  relation_id: "fieldLinkedRelation",

  // persons
  name: "fullName",
  first_name: "firstName",
  middle_name: "middleName",
  surname: "surname",
  nickname: "nickname",
  gender: "genderLabel",
  birth_date: "birth",
  birth_place: "birthPlace",
  death_date: "death",
  death_place: "deathPlace",
  alive: "status",
  notes: "notes",
  research_notes: "researchNotes",
  is_placeholder: "fieldPlaceholder",
  privacy: "fieldPrivacy",
  avatar_path: "fieldPhoto",

  // relations
  marriage_flag: "fieldMarried",
  marriage_date: "marriageDateLabel",
  marriage_place: "marriagePlaceLabel",
  relationship_type: "relTypeLabel",
  is_ended: "fieldRelationEnded",
  end_date: "endDateLabel",
  end_place: "endPlaceLabel",
  end_place_text: "endPlaceLabel",

  // life_events
  event_date: "eventDateStart",
  event_date_end: "eventDateEnd",
  place: "eventPlaceLabel",
  place_text: "eventPlaceLabel",
  profession: "eventProfessionLabel",
  residence: "eventResidenceLabel",
  area: "eventAreaLabel",
  house_number: "eventHouseNumberLabel",
  specification: "eventSpecificationLabel",
  age_at_event: "eventAgeLabel",
  info: "eventInfoLabel",
  is_primary: "eventIsPrimaryLabel",

  // person_photos
  caption: "photoCaptionLabel",
  date_taken: "photoDateTakenLabel",
};

/**
 * Human label for a diff key. Unknown columns — a field added by a
 * later migration before this map catches up — degrade to a
 * de-underscored version of the column name rather than disappearing.
 */
export function fieldLabel(field: string, t: TranslationFn): string {
  const key = FIELD_LABEL_KEYS[field];
  if (key) return t(key);
  return field.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function eventKindLabel(kind: string | null, t: TranslationFn): string {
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

export function relationKindLabel(kind: string | null, t: TranslationFn): string {
  switch (kind) {
    case "partner": return t("relKindPartner");
    case "parent_child": return t("relKindParentChild");
    case "lives_with": return t("relKindLivesWith");
    default: return t("relKindOther");
  }
}

function relationshipTypeLabel(type: string, t: TranslationFn): string {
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

/**
 * Format one side of a diff. Enum columns get their drawer label so a
 * reader never sees "V" or "church_married"; everything absent collapses
 * to a single em-dash so "added a value" and "cleared a value" read the
 * same way in both directions.
 */
export function formatFieldValue(
  field: string,
  value: unknown,
  t: TranslationFn,
  entityType?: string
): string {
  if (value === null || value === undefined || value === "") return EMPTY_VALUE;

  // `kind` is two different enums depending on which table the row came
  // from, and they overlap on 'other' — so the entity type has to
  // disambiguate rather than a lookup order.
  if (field === "kind" && typeof value === "string") {
    return entityType === "relation"
      ? relationKindLabel(value, t)
      : eventKindLabel(value, t);
  }

  if (field === "gender") {
    if (value === "M") return t("genderMale");
    if (value === "V") return t("genderFemale");
    return t("genderUnknown");
  }

  // Tri-state on purpose: persons.alive is nullable, and "we don't know"
  // is a genuinely different statement from "deceased".
  if (field === "alive") {
    if (value === true) return t("statusLiving");
    if (value === false) return t("statusDeceased");
    return t("statusUnknown");
  }

  if (field === "relationship_type" && typeof value === "string") {
    return relationshipTypeLabel(value, t);
  }

  if (typeof value === "boolean") return value ? t("yes") : t("no");
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;

  return JSON.stringify(value);
}

/** One `{"o": …, "n": …}` entry, or the `{"changed": true}` marker. */
export interface DiffEntry {
  o?: unknown;
  n?: unknown;
  changed?: boolean;
}

export interface ReadableDiff {
  field: string;
  label: string;
  /** True for notes/photo: we log that it changed, never the content. */
  markerOnly: boolean;
  from: string;
  to: string;
}

/**
 * Diff order follows FIELD_LABEL_KEYS, so a person edit always reads
 * name → dates → places → status regardless of the order Postgres
 * happened to walk the columns in. Unmapped fields sort last,
 * alphabetically, so the ordering stays stable rather than arbitrary.
 */
const FIELD_ORDER = Object.keys(FIELD_LABEL_KEYS);

// A place is stored twice — as a link to a `places` row and, when it could
// not be linked, as free text. Moving between the two changes both columns
// at once, so the log carries `place` and `place_text` (or `end_place` and
// `end_place_text`) together. They share one label, so the feed printed the
// same field twice with contradictory halves: "Ended at: — → Utrecht" above
// "Ended at: Utrecht → —", for an edit where a reader can see no change at
// all. In the digest, where only two details fit, the pair also crowded out
// everything else that happened.
//
// Read them as the one thing they are: whichever side has a value is the
// value, and if both sides then say the same thing, nothing happened.
const PLACE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["place", "place_text"],
  ["end_place", "end_place_text"],
];

function collapsePlacePairs(
  entries: Array<[string, DiffEntry]>
): Array<[string, DiffEntry]> {
  const byField = new Map(entries);
  let out = entries;

  for (const [linked, text] of PLACE_PAIRS) {
    const a = byField.get(linked);
    const b = byField.get(text);
    if (!a || !b || a.changed === true || b.changed === true) continue;

    const side = (x: unknown, y: unknown) => {
      const pick = (v: unknown) =>
        typeof v === "string" && v.trim() !== "" ? v.trim() : null;
      return pick(x) ?? pick(y);
    };
    const from = side(a.o, b.o);
    const to = side(a.n, b.n);

    out = out.filter(([f]) => f !== linked && f !== text);
    if (from !== to) out = [...out, [linked, { o: from, n: to }]];
  }

  return out;
}

export function readableDiff(
  changes: unknown,
  t: TranslationFn,
  entityType?: string
): ReadableDiff[] {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return [];
  }
  const entries = collapsePlacePairs(
    Object.entries(changes as Record<string, DiffEntry>)
  );

  entries.sort(([a], [b]) => {
    const ia = FIELD_ORDER.indexOf(a);
    const ib = FIELD_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });

  return entries.map(([field, entry]) => ({
    field,
    label: fieldLabel(field, t),
    markerOnly: entry?.changed === true,
    from: formatFieldValue(field, entry?.o, t, entityType),
    to: formatFieldValue(field, entry?.n, t, entityType),
  }));
}
