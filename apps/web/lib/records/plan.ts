// A review plan: everything one record would change, laid out so a
// person can say yes or no to each piece of it.
//
// This is the contract between the two extraction routes and the one
// review panel, and it is deliberately *inert* — no ids of things to
// write, no SQL, no ordering assumptions. It says "this person on the
// document looks like that person in the tree, here is what the document
// adds, here is where the two disagree". The applier turns the approved
// subset into calls to the same server actions the drawer uses.
//
// `fieldUpdates` reuses ProposedPersonFields from lib/ai/proposals.ts
// rather than defining its own shape. That type has no `hidden` and no
// `isPlaceholder`, which is why a record scan cannot propose either one
// in any mode, including auto — the field is not expressible, so there is
// no code path to forget to check.
//
// Types only; the review panel is a client component and imports this.

import type {
  ArchiveScan,
  Confidence,
  ExtractedRecord,
  PersonRole,
} from "./extraction";
import type { LifeEventKind, ProposedPersonFields } from "@/lib/ai/proposals";

/** Where the record came from — shown to the user, stored on the source. */
export type Provenance =
  | { kind: "scan"; scanId: string }
  | {
      kind: "provider";
      /** Registry id: "openarch", "wikitree", "websearch". */
      provider: string;
      url: string;
      externalId: string;
    };

/**
 * Why the matcher thinks two people are the same. Machine codes, not
 * sentences: the panel renders them through the dictionary, so a Dutch
 * reader gets Dutch reasons for a match found by English-language code.
 */
export type MatchReason =
  | "nameExact"
  | "surname"
  | "firstName"
  | "firstNamePrefix"
  | "birthYearExact"
  | "birthYearClose"
  | "deathYearExact"
  | "deathYearClose"
  | "birthPlace"
  | "deathPlace";

/**
 * Enough of an existing person to build a whole-row update from without
 * the review panel holding the tree payload.
 *
 * A person update is a whole-row write, so every field the record does
 * NOT mention still has to be sent back exactly as stored — sending ""
 * would be an erasure, not an edit. The slim payload has all of these
 * except notes and the raw date encodings, which the applier fetches
 * live from /api/persons/{id} at apply time.
 */
export interface PersonSnapshot {
  name: string;
  firstName: string;
  middleName: string;
  surname: string;
  nickname: string;
  gender: "M" | "V" | "X";
  birthPlace: string;
  deathPlace: string;
  alive: boolean | null;
  isPlaceholder: boolean;
  /** The optimistic-lock token updatePerson compares against. */
  updatedAt: string;
}

/** One existing person the matcher thinks this could be. */
export interface MatchCandidate {
  personId: string;
  name: string;
  birth: string | null;
  death: string | null;
  birthPlace: string | null;
  score: number;
  reasons: MatchReason[];
  /**
   * Where this candidate and the record disagree. Per candidate rather
   * than per item, because the answer changes the moment the reviewer
   * picks a different person from the list — and a conflict list that
   * describes somebody else is worse than none.
   *
   * Display only. The applier re-reads the person at apply time and
   * decides again against live values; this snapshot can be minutes old
   * by the time Apply is pressed.
   */
  conflicts: FieldConflict[];
  /** What the applier needs to write to this person. */
  snapshot: PersonSnapshot;
}

/**
 * A field the record and the tree both have, and disagree about. Never
 * applied unless the user ticks it — the default everywhere is
 * fill-blanks-only, because a transcription is a reading of a document
 * and the tree may hold a better one.
 */
export interface FieldConflict {
  field: keyof ProposedPersonFields;
  current: string;
  proposed: string;
}

export type PersonDecision =
  | { kind: "match"; personId: string }
  | { kind: "create" }
  | { kind: "skip" };

export interface ReviewPersonItem {
  /** Joins to relations and events. Same ref the extraction used. */
  ref: string;
  role: PersonRole;
  displayName: string;
  gender: "M" | "V" | "X";
  confidence: Confidence;
  notes: string;
  /**
   * Everything the record offers about them, unconditionally — not
   * filtered against the tree. The applier fills blanks from this and
   * touches an existing value only where the reviewer said to, working
   * from a fresh read rather than from this snapshot.
   */
  fieldUpdates: ProposedPersonFields;
  /** Best first, at most MAX_CANDIDATES. */
  candidates: MatchCandidate[];
  /** What the matcher recommends; the panel pre-selects it. */
  suggestion: PersonDecision;
  /**
   * True when this item is safe to apply with nobody watching: a
   * confident match or a clean create, no conflicting fields, and the
   * transcription itself was not flagged low-confidence. The only thing
   * `auto` mode is allowed to touch.
   */
  unambiguous: boolean;
}

export interface ReviewRelationItem {
  kind: "parent_child" | "partner";
  /** For parent_child, person1 is the CHILD — the app's canonical order. */
  person1Ref: string;
  person2Ref: string;
  note: string;
  /**
   * Partner rows only, and only when the record IS the marriage. Empty
   * unless the date survived normalisation: relations.marriage_date_raw
   * is validated against FLEX_DATE_RE, so "ca. 1890" has nowhere to go
   * and is left to the citation rather than silently rounded to 1890.
   */
  marriageDateRaw: string;
  marriagePlace: string;
}

/**
 * Derived in code from the record type and each person's role — never
 * reported by the model. See to-plan.ts for the mapping.
 */
export interface ReviewEventItem {
  personRef: string;
  eventKind: LifeEventKind;
  eventDateRaw: string;
  placeText: string;
  profession: string;
  residence: string;
  info: string;
}

export interface ReviewSource {
  title: string;
  citation: string;
  url: string;
}

export interface ReviewPlan {
  provenance: Provenance;
  record: ExtractedRecord;
  persons: ReviewPersonItem[];
  relations: ReviewRelationItem[];
  events: ReviewEventItem[];
  source: ReviewSource;
  /** The scanned original, when the provider published one. */
  archiveScan: ArchiveScan | null;
}

/** Human-readable label for a provenance, for the panel header. */
export function provenanceLabel(p: Provenance): string {
  return p.kind === "scan" ? "scan" : p.provider;
}
