// The one shape a record takes between "somebody read it" and "the tree
// might learn something from it".
//
// Feature A fills it from a photograph, through the model's vision. Feature
// B fills it from a provider's structured answer, in plain code, and only
// falls back to the model for a loose web-search hit. Everything
// downstream — the matcher, the plan, the review panel, the applier —
// sees exactly one type and has no idea which door the record came in
// through. That is the whole reason it exists.
//
// Two rules shaped the schema, and both are about what the model is NOT
// asked to do:
//
//  1. **No events array.** The model reports people and their roles on a
//     document; the life events that follow (a baptism for a baptism
//     record, a witness event for a witness) are derived in code by
//     to-plan.ts. Asking a model to also pick from a fifteen-value
//     Postgres enum is a hallucination surface bought for nothing.
//
//  2. **Everything is required, "" means absent.** Structured outputs are
//     far more reliable when the schema has no optional keys — the model
//     answers every field or none. An empty string is the app's own
//     "nothing recorded" everywhere else too (see PersonEdits), so the
//     convention needs no translation layer.
//
// Types only. Imported by client components (the review panel) as well as
// by the routes, so nothing server-only may appear here.

export const RECORD_TYPES = [
  "birth",
  "baptism",
  "marriage",
  "marriage_banns",
  "death",
  "burial",
  "census",
  "residence",
  "military",
  "notarial",
  "other",
] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

/**
 * What a person was TO the document. Not what they were to each other —
 * that is what `relationships` is for. A father on a birth certificate is
 * `father`; the fact that he is also the child's parent is a relationship.
 */
export const PERSON_ROLES = [
  "subject",
  "child",
  "father",
  "mother",
  "bride",
  "groom",
  "partner",
  "deceased",
  "witness",
  "informant",
  "other",
] as const;
export type PersonRole = (typeof PERSON_ROLES)[number];

export const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];

export interface ExtractedPerson {
  /** "p1", "p2", … — the only handle relationships have. */
  ref: string;
  role: PersonRole;
  /** Full name as written. The other three are its parts, when separable. */
  name: string;
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  /** Free text, exactly as printed: "12-03-1897", "1897", "ca. 1890". */
  birthDateRaw: string;
  birthPlace: string;
  deathDateRaw: string;
  deathPlace: string;
  /** As stated on the record ("oud 34 jaren"); "" when not stated. */
  ageAtRecord: string;
  occupation: string;
  residence: string;
  confidence: Confidence;
  /** Anything the reader should know: a struck-through word, a guess. */
  notes: string;
}

export interface ExtractedRelationship {
  kind: "parent_child" | "partner";
  /** For parent_child this is the CHILD — the app's own canonical order. */
  person1Ref: string;
  /** For parent_child this is the PARENT. */
  person2Ref: string;
  note: string;
}

/** The scanned original a provider publishes, when it publishes one. */
export interface ArchiveScan {
  /** A viewable image, direct from the holding archive's own CDN. */
  thumbUrl: string;
  /** A page a human can open — never rendered as an `<img>`: the app's
   *  CSP pins `img-src`, and an arbitrary archive CDN is not on it. */
  viewerUrl: string;
}

export interface ExtractedRecord {
  recordType: RecordType;
  /** The date of the record itself (registration/event), as written. */
  recordDateRaw: string;
  placeText: string;
  /** Archive, register, collection — whatever names the holding body. */
  archiveOrSource: string;
  registrationNumber: string;
  /** The readable text of the document, or as much as could be read. */
  transcript: string;
  /** One sentence on what was hard to read and what was guessed. */
  confidenceNote: string;
  persons: ExtractedPerson[];
  relationships: ExtractedRelationship[];
}

// ── The JSON schema the model is held to ─────────────────────────────
//
// Passed as `output_config.format` for Feature A and as the
// `report_record` tool's input schema for Feature B's web-search hits.
// Same literal in both places on purpose: a drift between them would
// mean two subtly different record shapes reaching one matcher.

const PERSON_SCHEMA = {
  type: "object",
  properties: {
    ref: {
      type: "string",
      description: "A short handle for this person: p1, p2, p3, …",
    },
    role: {
      type: "string",
      enum: [...PERSON_ROLES],
      description: "What this person is TO the document.",
    },
    name: { type: "string", description: "Full name as written, or ''." },
    firstName: { type: "string" },
    surname: {
      type: "string",
      description:
        "Family name including any Dutch prefix (de, van, van der), as written.",
    },
    gender: {
      type: "string",
      enum: ["M", "V", "X"],
      description:
        "M male, V female (Dutch 'vrouw'), X unknown. Use X unless the record says.",
    },
    birthDateRaw: {
      type: "string",
      description:
        "Exactly as written: '12-03-1897', '1897', 'ca. 1890'. '' if absent.",
    },
    birthPlace: { type: "string" },
    deathDateRaw: { type: "string" },
    deathPlace: { type: "string" },
    ageAtRecord: {
      type: "string",
      description: "The age stated on the record, e.g. '34'. '' if absent.",
    },
    occupation: { type: "string" },
    residence: { type: "string" },
    confidence: {
      type: "string",
      enum: [...CONFIDENCE_LEVELS],
      description:
        "How sure you are of THIS person's details. 'low' when the hand is hard to read or the name is a guess.",
    },
    notes: { type: "string" },
  },
  required: [
    "ref",
    "role",
    "name",
    "firstName",
    "surname",
    "gender",
    "birthDateRaw",
    "birthPlace",
    "deathDateRaw",
    "deathPlace",
    "ageAtRecord",
    "occupation",
    "residence",
    "confidence",
    "notes",
  ],
  additionalProperties: false,
} as const;

const RELATIONSHIP_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["parent_child", "partner"] },
    person1Ref: {
      type: "string",
      description: "For parent_child this MUST be the CHILD's ref.",
    },
    person2Ref: {
      type: "string",
      description: "For parent_child this MUST be the PARENT's ref.",
    },
    note: { type: "string" },
  },
  required: ["kind", "person1Ref", "person2Ref", "note"],
  additionalProperties: false,
} as const;

export const EXTRACTED_RECORD_SCHEMA = {
  type: "object",
  properties: {
    recordType: { type: "string", enum: [...RECORD_TYPES] },
    recordDateRaw: {
      type: "string",
      description: "The date of the record or the event it registers, as written.",
    },
    placeText: {
      type: "string",
      description: "The municipality or parish the record belongs to.",
    },
    archiveOrSource: {
      type: "string",
      description: "Archive, register or collection named on the document.",
    },
    registrationNumber: { type: "string" },
    transcript: {
      type: "string",
      description:
        "The readable text of the document. Transcribe, do not translate or modernise.",
    },
    confidenceNote: {
      type: "string",
      description: "One sentence: what was hard to read, what you guessed.",
    },
    persons: { type: "array", items: PERSON_SCHEMA },
    relationships: { type: "array", items: RELATIONSHIP_SCHEMA },
  },
  required: [
    "recordType",
    "recordDateRaw",
    "placeText",
    "archiveOrSource",
    "registrationNumber",
    "transcript",
    "confidenceNote",
    "persons",
    "relationships",
  ],
  additionalProperties: false,
} as const;

// ── Narrowing whatever came back ─────────────────────────────────────
//
// Structured outputs are enforced by the API, and the providers are
// mapped by our own code — so in principle nothing malformed arrives.
// In practice this is the boundary between "text a model wrote" and
// "arguments to a database write", and a boundary that trusts its input
// is not a boundary. Everything below coerces rather than throws: a
// record with one unreadable field is still worth showing a human.

const MAX_PERSONS = 25;
const MAX_RELATIONSHIPS = 40;
const MAX_TRANSCRIPT = 8000;
const MAX_FIELD = 300;

function str(v: unknown, max = MAX_FIELD): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function oneOf<T extends string>(
  v: unknown,
  allowed: readonly T[],
  fallback: T
): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v)
    ? (v as T)
    : fallback;
}

export function normalizeExtractedRecord(input: unknown): ExtractedRecord {
  const raw = (input ?? {}) as Record<string, unknown>;

  const persons: ExtractedPerson[] = [];
  const seenRefs = new Set<string>();
  const rawPersons = Array.isArray(raw.persons) ? raw.persons : [];
  for (const entry of rawPersons.slice(0, MAX_PERSONS)) {
    const p = (entry ?? {}) as Record<string, unknown>;
    // A ref is a join key. Anything that would collide — a repeat, or an
    // empty string — gets a positional one instead of silently merging
    // two people into one.
    let ref = str(p.ref, 20);
    if (!ref || seenRefs.has(ref)) ref = `p${persons.length + 1}`;
    if (seenRefs.has(ref)) continue;
    seenRefs.add(ref);

    const name = str(p.name);
    const firstName = str(p.firstName, 100);
    const surname = str(p.surname, 100);
    persons.push({
      ref,
      role: oneOf(p.role, PERSON_ROLES, "other"),
      // A person with parts but no full name still deserves a label, and
      // the applier writes `name` — an empty one would be refused by
      // CreatePersonSchema after the user had already approved the plan.
      name: name || [firstName, surname].filter(Boolean).join(" "),
      firstName,
      surname,
      gender: oneOf(p.gender, ["M", "V", "X"] as const, "X"),
      birthDateRaw: str(p.birthDateRaw, 50),
      birthPlace: str(p.birthPlace, 200),
      deathDateRaw: str(p.deathDateRaw, 50),
      deathPlace: str(p.deathPlace, 200),
      ageAtRecord: str(p.ageAtRecord, 20),
      occupation: str(p.occupation, 200),
      residence: str(p.residence, 200),
      confidence: oneOf(p.confidence, CONFIDENCE_LEVELS, "medium"),
      notes: str(p.notes, 1000),
    });
  }

  const relationships: ExtractedRelationship[] = [];
  const rawRels = Array.isArray(raw.relationships) ? raw.relationships : [];
  for (const entry of rawRels.slice(0, MAX_RELATIONSHIPS)) {
    const r = (entry ?? {}) as Record<string, unknown>;
    const person1Ref = str(r.person1Ref, 20);
    const person2Ref = str(r.person2Ref, 20);
    // An edge to somebody who isn't on the record, or a self-loop, is
    // dropped here rather than surviving to fail at addRelation with a
    // message about a person the user never saw.
    if (!seenRefs.has(person1Ref) || !seenRefs.has(person2Ref)) continue;
    if (person1Ref === person2Ref) continue;
    relationships.push({
      kind: r.kind === "partner" ? "partner" : "parent_child",
      person1Ref,
      person2Ref,
      note: str(r.note, 500),
    });
  }

  return {
    recordType: oneOf(raw.recordType, RECORD_TYPES, "other"),
    recordDateRaw: str(raw.recordDateRaw, 50),
    placeText: str(raw.placeText, 200),
    archiveOrSource: str(raw.archiveOrSource, 500),
    registrationNumber: str(raw.registrationNumber, 100),
    transcript: str(raw.transcript, MAX_TRANSCRIPT),
    confidenceNote: str(raw.confidenceNote, 1000),
    persons,
    relationships,
  };
}
