// What the model is allowed to ask for, and nothing it can do by itself.
//
// The chat's `propose_edit` tool does not write. It records one of these
// and returns "recorded"; the panel renders a confirmation card; a human
// presses Confirm; and only then does the browser call the same route or
// server action the drawer's own Save button calls. That keeps every
// AI-originated write inside the paths
// that already enforce RLS, run the validation schemas, and land a
// change_log row you can undo from the history feed.
//
// Types only, no imports from server modules: the panel is a client
// component and needs this file too.

/** Fields a proposal may touch. A strict subset of PersonEdits. */
export interface ProposedPersonFields {
  name?: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  nickname?: string;
  gender?: "M" | "V" | "X";
  /** Raw date strings, exactly as the drawer's own inputs take them. */
  birthDateRaw?: string;
  deathDateRaw?: string;
  birthPlace?: string;
  deathPlace?: string;
  alive?: boolean | null;
  notes?: string;
}

/**
 * `hidden` and `isPlaceholder` are deliberately absent.
 *
 * `hidden` is the privacy control — owners and admins only, guarded by a
 * DB trigger as well as by RLS — and a chat message is not the place to
 * negotiate who can see a living relative. `isPlaceholder` turns a real
 * person into an N.N. stand-in; it is a data-shape decision, not a fact
 * about a family, and getting it wrong quietly discards a name.
 */
export type ProposedEdit =
  | {
      kind: "update_person_fields";
      personId: string;
      /** For the confirmation card — never trusted as the write target. */
      personName: string;
      fields: ProposedPersonFields;
      /** One sentence, in the reader's language, saying what changes. */
      summary: string;
    }
  | {
      kind: "add_person";
      anchorPersonId: string;
      anchorName: string;
      role: "parent" | "partner" | "child";
      name: string;
      gender: "M" | "V" | "X";
      summary: string;
    }
  | {
      kind: "add_relation";
      /** For parent_child, person1 is the CHILD and person2 the PARENT. */
      person1Id: string;
      person1Name: string;
      person2Id: string;
      person2Name: string;
      relationKind: "partner" | "parent_child" | "lives_with";
      summary: string;
    }
  | {
      kind: "add_life_event";
      personId: string;
      personName: string;
      eventKind: LifeEventKind;
      eventDateRaw: string;
      placeText: string;
      profession: string;
      residence: string;
      info: string;
      summary: string;
    };

/**
 * Mirrors the event_kind enum (migrations 0023 + 0046) and
 * LIFE_EVENT_KIND_ENUM in lib/validation/schemas.ts — which is what
 * actually validates the value on the way in. Keep all three in step.
 */
export type LifeEventKind =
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

export const LIFE_EVENT_KINDS: readonly LifeEventKind[] = [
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

/** One chat turn as it travels between the panel and the route. */
export interface AiChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AiChatResponse {
  /** Server-computed charts returned by the optional Insights context. */
  charts?: import("@/lib/insights/ai").InsightChart[];
  ok: true;
  /** Set when the model declined; `text` is then a fixed apology. */
  refusal?: boolean;
  text: string;
  proposals: ProposedEdit[];
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
}
