// Shared vocabulary for the GEDCOM package.
//
// Two rules shape everything in here:
//
//   1. Warnings are CODES, never prose. They are persisted into
//      import_jobs.stats and rendered in two locales, so the text lives in
//      the web app's translation table and only the code + params travel.
//   2. Params are redaction-safe by construction: tags, xrefs, line
//      numbers, counts, and short snippets — never the value of a
//      sensitive tag (SSN/IDNO/vendor `_*`). See REDACTED_TAGS.

/** Stable machine codes. One per distinct thing that can go wrong. */
export type WarningCode =
  // encoding
  | "encoding_declared_mismatch"
  | "encoding_undecodable_byte"
  | "encoding_unknown_charset"
  | "encoding_ansel_unknown_byte"
  // tokenizer
  | "line_too_long"
  | "line_malformed"
  | "level_jump"
  | "cap_lines"
  | "cap_records"
  | "cap_depth"
  | "cap_value_length"
  | "missing_trailer"
  | "missing_header"
  // dates
  | "date_unparsed"
  | "date_calendar_escape"
  | "date_phrase_only"
  // structure
  | "xref_dangling"
  | "xref_duplicate"
  | "parent_child_cycle"
  | "extra_parents"
  | "second_name_aliased"
  | "notes_truncated"
  | "remarriage_collision"
  | "asso_duplicate"
  | "duplicate_vital_event"
  | "adoption_archived"
  | "sensitive_tag_archived"
  | "divorce_filing_not_ending"
  | "single_spouse_family"
  | "same_sex_slot_assignment"
  | "version_not_551";

export interface GedcomWarning {
  code: WarningCode;
  /** 1-based line in the decoded source, when we know it. */
  line?: number;
  /** Redaction-safe detail: tags, xrefs, counts, short snippets. */
  params?: Record<string, string | number>;
}

/**
 * Tags whose *values* must never appear in a warning param or in the
 * persisted import report. The full text still reaches the byte-perfect
 * bucket archive and `import_records`, both service-role-only.
 */
export const REDACTED_TAGS = new Set(["SSN", "IDNO", "RFN", "AFN"]);

export function isRedactedTag(tag: string): boolean {
  return REDACTED_TAGS.has(tag) || tag.startsWith("_");
}

/** A GEDCOM date, kept verbatim alongside whatever we could decode. */
export interface GedcomDate {
  /** Exactly the bytes after `DATE `, never rewritten. */
  raw: string;
  /** ISO YYYY[-MM[-DD]] for the anchor date, or null. */
  decoded: string | null;
  /** ABT/EST/CAL/BEF/AFT/BET/FROM/TO/INT, lowercased; null when plain. */
  qualifier: DateQualifier | null;
  /** Second date of a BET…AND / FROM…TO range, decoded. */
  decodedEnd?: string | null;
}

export type DateQualifier =
  | "abt"
  | "cal"
  | "est"
  | "bef"
  | "aft"
  | "bet"
  | "from"
  | "to"
  | "int"
  | "phrase";

/** Mirrors the `gender` enum in the database. */
export type Gender = "M" | "V" | "X";

/** Mirrors the `event_kind` enum (0023 + 0046). */
export type EventKind =
  | "baptism"
  | "burial"
  | "cremation"
  | "profession"
  | "residence"
  | "marriage_banns"
  | "church_wedding"
  | "divorce"
  | "witness_baptism"
  | "marriage_witness"
  | "stillborn"
  | "death_circumstance"
  | "alias"
  | "origin"
  | "other";

export const EVENT_KINDS: ReadonlySet<string> = new Set<EventKind>([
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
]);

/** Mirrors the `partner_relationship_type` enum (0043). */
export type PartnerRelationshipType =
  | "married"
  | "church_married"
  | "betrothed"
  | "partnership"
  | "living_together"
  | "lat"
  | "extramarital"
  | "other";

/** Mirrors the `relation_kind` enum. */
export type RelationKind = "partner" | "parent_child" | "lives_with" | "other";

export interface GedcomPerson {
  /** `@I17@` — the identity used by every cross-reference. */
  xref: string;
  /** Composed display name, ≤200 chars (0008). */
  name: string;
  firstName: string;
  middleName: string;
  surname: string;
  nickname: string;
  gender: Gender;
  birth: GedcomDate | null;
  birthPlace: string | null;
  death: GedcomDate | null;
  deathPlace: string | null;
  /** false when the file says dead; null when it is silent. Never true-by-default. */
  alive: boolean | null;
  notes: string;
  /** Source citations: xref of a SOUR record, plus flattened PAGE/QUAY. */
  sourceRefs: Array<{ xref: string; note: string }>;
  /** File order, 1-based — becomes persons.source_id. */
  order: number;
}

export interface GedcomEdge {
  kind: RelationKind;
  /** For parent_child this is the CHILD (schema: person1 = child). */
  p1: string;
  p2: string;
  /** FAM this edge came from, for diagnostics and remarriage handling. */
  famXref: string | null;
  relationshipType: PartnerRelationshipType | null;
  /** Verbatim source code (`MARR.TYPE`, `ASSO.RELA`), preserved for audit. */
  relationshipTypeRaw: string | null;
  marriageFlag: boolean;
  marriage: GedcomDate | null;
  marriagePlace: string | null;
  isEnded: boolean;
  end: GedcomDate | null;
  endPlace: string | null;
  notes: string;
  /** File order, 1-based — becomes relations.source_id. */
  order: number;
}

/** Key an edge by its endpoints so events can attach without ids. */
export function edgeKey(kind: RelationKind, p1: string, p2: string): string {
  return `${p1}|${p2}|${kind}`;
}

export interface GedcomEvent {
  kind: EventKind;
  /** Exactly one of these two is set (mirrors the life_events CHECK). */
  personXref: string | null;
  edge: string | null;
  date: GedcomDate | null;
  dateEnd: GedcomDate | null;
  place: string | null;
  /** Original GEDCOM tag or EVEN.TYPE — what makes `other` legible. */
  specification: string;
  info: string;
  profession: string;
  residence: string;
  ageAtEvent: number | null;
  order: number;
}

export interface GedcomSource {
  xref: string;
  title: string;
  citation: string;
  order: number;
}

/**
 * An unmapped leftover, archived verbatim. `raw` is the re-serialized
 * subtree with levels rebased to 0 so it can be re-emitted on export.
 */
export interface GedcomFragment {
  recordType: "INDI" | "FAM" | "SOUR" | "NOTE" | "SUBM" | "OBJE" | "HEAD" | "OTHER";
  xref: string | null;
  raw: string;
}

export interface GedcomHeader {
  /** What HEAD.CHAR claimed. */
  charsetDeclared: string | null;
  /** What the bytes actually were. */
  charsetDetected: string;
  /** HEAD.GEDC.VERS. */
  version: string | null;
  /** HEAD.SOUR — which program wrote the file. */
  producer: string | null;
}

export interface GedcomDomain {
  header: GedcomHeader;
  persons: GedcomPerson[];
  edges: GedcomEdge[];
  events: GedcomEvent[];
  sources: GedcomSource[];
  fragments: GedcomFragment[];
  warnings: GedcomWarning[];
  /** tag → count, for the "we saw 412 _UID lines" line in the report. */
  unknownTags: Record<string, number>;
}
