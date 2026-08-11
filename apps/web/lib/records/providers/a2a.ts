// A2A → ExtractedRecord, in code.
//
// A2A ("Archief 2 Archief") is the Dutch archival interchange format that
// Open Archives publishes its 190-million-odd civil-registration records
// in. It is already structured: a source, an event, a list of persons,
// and a list of relations saying what each person was to the event. That
// is almost exactly the shape this app's extraction contract has, which
// means the model never needs to read a provider's answer at all.
//
// That is the point of this file. A model asked to "report the record you
// found" will occasionally report a date one digit different from the one
// it was shown, and there is no way for a reviewer to tell — the wrong
// date looks exactly as plausible as the right one. Mapped in code, a
// date is either the provider's date or an empty field.
//
// Verified against four live show.json calls (a birth, a marriage, a
// death, a 1713 baptism) — the fixtures in __tests__/fixtures/ are those
// calls, unedited. show.json answers with exactly this shape, no
// wrapping envelope: {Person: [...], Event: {...}, RelationEP: [...],
// Source: {...}} at the top level. Everything below still reads
// defensively — every path has a fallback, every missing field becomes
// "", and a document it cannot make sense of returns null rather than a
// half-invented record — because the *next* archive to answer through
// this endpoint is still one this app hasn't seen.

import { fold } from "@/lib/text/fold";
import type {
  ArchiveScan,
  ExtractedPerson,
  ExtractedRecord,
  ExtractedRelationship,
  PersonRole,
  RecordType,
} from "../extraction";
import { normalizeExtractedRecord } from "../extraction";

// ── Reading a loosely-typed tree ─────────────────────────────────────
//
// A2A is namespaced ("a2a:PersonName"), but different endpoints and
// different eras of the API have shipped it with and without the prefix.
// `pick` accepts either, so the mapper does not have to care which one
// this document happens to use.

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function pick(node: unknown, ...names: string[]): unknown {
  if (!isObject(node)) return undefined;
  for (const name of names) {
    if (name in node) return node[name];
    const prefixed = `a2a:${name}`;
    if (prefixed in node) return node[prefixed];
  }
  return undefined;
}

function text(node: unknown, ...names: string[]): string {
  const v = names.length ? pick(node, ...names) : node;
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(v);
  // Some serialisations wrap a scalar as { "#text": "…" } or { value: … }.
  if (isObject(v)) {
    const inner = v["#text"] ?? v.value ?? v["a2a:value"];
    if (typeof inner === "string") return inner.trim();
    if (typeof inner === "number") return String(inner);
  }
  return "";
}

function list(node: unknown, ...names: string[]): unknown[] {
  const v = names.length ? pick(node, ...names) : node;
  if (Array.isArray(v)) return v;
  // A single-element list is often serialised as the bare object.
  if (v === undefined || v === null) return [];
  return [v];
}

// ── Dates ────────────────────────────────────────────────────────────

/**
 * An A2A date is {Year, Month, Day} with any part absent. Rendered in the
 * Dutch civil order the rest of this app writes raw dates in, and never
 * padded out to a precision the record does not have: a year on its own
 * stays a year.
 */
export function a2aDate(node: unknown): string {
  if (typeof node === "string") return node.trim();
  const year = text(node, "Year");
  const month = text(node, "Month");
  const day = text(node, "Day");
  if (!year) return "";
  const pad = (s: string) => (s.length === 1 ? `0${s}` : s);
  if (day && month) return `${pad(day)}-${pad(month)}-${year}`;
  if (month) return `${pad(month)}-${year}`;
  return year;
}

function a2aPlace(node: unknown): string {
  if (typeof node === "string") return node.trim();
  return text(node, "Place", "PlaceName", "EventPlace");
}

// ── Vocabulary ───────────────────────────────────────────────────────
//
// Dutch, because the source is Dutch. Matched on a folded substring
// rather than on equality: the archives are not consistent about
// "Geboorte" vs "BS Geboorte" vs "Geboorteakte".

// Order is load-bearing: "ondertrouw" contains "trouw", and
// "huwelijksafkondiging" contains "huwelijk". First match wins, so the
// more specific wording has to come first or a banns entry is read as a
// marriage — which would put a wedding date on a couple who were only
// three weeks from one.
//
// Both the singular and the DTB plural are listed. The registers are
// catalogued as "DTB Dopen / Trouwen / Begraven", which is where the
// three-letter abbreviation comes from, and none of those three words
// contains its own singular.
const EVENT_TYPES: Array<[string, RecordType]> = [
  ["ondertrouw", "marriage_banns"],
  ["huwelijksafkondiging", "marriage_banns"],
  ["huwelijksbijlage", "marriage"],
  ["huwelijk", "marriage"],
  ["trouw", "marriage"],
  ["geboorte", "birth"],
  ["doop", "baptism"],
  ["dopen", "baptism"],
  ["gedoopt", "baptism"],
  ["overlijden", "death"],
  ["overleden", "death"],
  ["begraaf", "burial"],
  ["begraven", "burial"],
  ["volkstelling", "census"],
  ["bevolkingsregister", "residence"],
  ["militie", "military"],
  ["notari", "notarial"],
];

export function a2aRecordType(eventType: string): RecordType {
  const t = fold(eventType);
  for (const [needle, type] of EVENT_TYPES) {
    if (t.includes(needle)) return type;
  }
  return "other";
}

/**
 * An A2A relation type is what a person was to the event, sometimes with
 * a qualifier saying whose parent they were ("Vader van de bruid").
 *
 * @returns the app's role, plus which principal the person is a parent of
 *   when the relation says so.
 */
export function a2aRole(relationType: string): {
  role: PersonRole;
  parentOf: "bride" | "groom" | null;
} {
  const t = fold(relationType);

  // "Bruidegom" contains "bruid", so it has to be tested first — the
  // whole marriage falls apart if the groom is read as the bride.
  const parentOf: "bride" | "groom" | null = t.includes("bruidegom")
    ? "groom"
    : t.includes("bruid")
      ? "bride"
      : null;

  if (t.includes("vader")) return { role: "father", parentOf };
  if (t.includes("moeder")) return { role: "mother", parentOf };
  if (t.includes("getuige")) return { role: "witness", parentOf: null };
  if (t.includes("aangever") || t.includes("informant")) {
    return { role: "informant", parentOf: null };
  }
  if (t.includes("bruidegom")) return { role: "groom", parentOf: null };
  if (t.includes("bruid")) return { role: "bride", parentOf: null };
  if (t.includes("overleden")) return { role: "deceased", parentOf: null };
  if (t.includes("kind")) return { role: "child", parentOf: null };
  if (
    t.includes("echtgeno") ||
    t.includes("partner") ||
    t.includes("weduw")
  ) {
    return { role: "partner", parentOf: null };
  }
  if (t.includes("dopeling") || t.includes("gedoopte")) {
    return { role: "child", parentOf: null };
  }
  return { role: "other", parentOf: null };
}

/**
 * "Onbekend" (unknown) is a real, observed value — a 1880 Groningen
 * marriage record has it for all six people on it, presumably because
 * that archive's index never recorded gender at all. It falls through to
 * X exactly like an absent field, which is the correct reading: recorded
 * as "not stated" is not evidence of anything.
 */
function a2aGender(raw: string): "M" | "V" | "X" {
  const g = fold(raw);
  if (g.startsWith("m") || g === "man" || g === "male") return "M";
  if (g.startsWith("v") || g === "vrouw" || g === "female") return "V";
  return "X";
}

function personName(node: unknown): {
  name: string;
  firstName: string;
  surname: string;
} {
  const nameNode = pick(node, "PersonName") ?? node;
  const firstName = text(nameNode, "PersonNameFirstName", "FirstName");
  const patronym = text(nameNode, "PersonNamePatronym", "Patronym");
  const prefix = text(nameNode, "PersonNamePrefixLastName", "PrefixLastName");
  const last = text(nameNode, "PersonNameLastName", "LastName");
  // A patronym ("Gerbens", "Ritskes") sits between the first name and the
  // family name — pre-1811 Frisian and Groninger naming before surnames
  // stabilised, and, per a live 1880 record, still recorded alongside an
  // already-stabilised surname decades later. It names the person; it is
  // not a fact to fold away.
  const surname = [patronym, prefix, last].filter(Boolean).join(" ");
  const literal = text(nameNode, "PersonNameLiteral", "Literal");
  const name = literal || [firstName, surname].filter(Boolean).join(" ");
  return { name, firstName, surname };
}

/**
 * The scanned original, when the archive publishes one. Never rendered as
 * an `<img>` — the app's CSP pins `img-src`, and an arbitrary archive CDN
 * is not on it — only linked out to.
 */
function a2aArchiveScan(source: unknown): ArchiveScan | null {
  const scans = pick(source, "SourceAvailableScans");
  const scan = list(scans, "Scan")[0];
  if (!scan) return null;
  const thumbUrl = text(scan, "Uri");
  const viewerUrl = text(scan, "UriViewer") || thumbUrl;
  if (!thumbUrl && !viewerUrl) return null;
  return { thumbUrl, viewerUrl };
}

// ── The mapper ───────────────────────────────────────────────────────

export interface A2AMapped {
  record: ExtractedRecord;
  /** Person key → the ref the record uses, for callers that need it. */
  refByKey: Record<string, string>;
  /** The scanned original, when the archive publishes one. */
  archiveScan: ArchiveScan | null;
}

/**
 * One A2A document as an ExtractedRecord.
 *
 * @returns null when the document names nobody — a hit with no people in
 *   it cannot become a review item, and an empty record on screen is
 *   worse than one fewer result.
 */
export function a2aToExtractedRecord(doc: unknown): A2AMapped | null {
  if (!isObject(doc)) return null;

  const source = pick(doc, "Source") ?? doc;
  const event = list(source, "Event", "SourceEvent")[0] ?? pick(doc, "Event");

  const eventTypeRaw =
    text(event, "EventType") ||
    text(source, "SourceType") ||
    text(doc, "eventtype", "sourcetype");
  const recordType = a2aRecordType(eventTypeRaw);

  const recordDateRaw =
    a2aDate(pick(event, "EventDate")) ||
    a2aDate(pick(source, "SourceDate", "SourceIndexDate"));
  const placeText =
    a2aPlace(pick(event, "EventPlace")) || a2aPlace(pick(source, "SourcePlace"));

  // "InstitutionName" is the live key ("AlleFriezen", "Gelders Archief");
  // "Institution" is kept for a fixture-only alternate spelling this
  // mapper was written against before any live call. "Archive" is NOT a
  // name — verified live, it is a reference code ("30-01", "1624") — so
  // it is never read as one.
  const reference = pick(source, "SourceReference");
  const archiveOrSource = [
    text(reference, "InstitutionName", "Institution"),
    text(reference, "Book"),
    text(reference, "Collection"),
    text(reference, "Section"),
  ]
    .filter(Boolean)
    .join(", ");
  const registrationNumber =
    text(reference, "DocumentNumber", "RegistryNumber") ||
    text(source, "SourceIndexDate");
  const archiveScan = a2aArchiveScan(source);

  // ── People ────────────────────────────────────────────────────────

  const rawPersons = list(doc, "Person").concat(list(source, "Person"));
  const persons: ExtractedPerson[] = [];
  const refByKey: Record<string, string> = {};

  for (const raw of rawPersons) {
    if (!isObject(raw)) continue;
    const key =
      text(raw, "pid") ||
      (typeof raw["@pid"] === "string" ? (raw["@pid"] as string).trim() : "") ||
      text(raw, "PersonKey", "id");
    if (key && refByKey[key]) continue; // both lists carried the same person

    const ref = `p${persons.length + 1}`;
    if (key) refByKey[key] = ref;

    const { name, firstName, surname } = personName(raw);
    persons.push({
      ref,
      // Corrected below from the relation list, which is where A2A says
      // what somebody was to the event.
      role: "other",
      name,
      firstName,
      surname,
      gender: a2aGender(text(raw, "Gender", "PersonGender")),
      birthDateRaw: a2aDate(pick(raw, "BirthDate")),
      birthPlace: a2aPlace(pick(raw, "BirthPlace")),
      deathDateRaw: a2aDate(pick(raw, "DeathDate")),
      deathPlace: a2aPlace(pick(raw, "DeathPlace")),
      ageAtRecord: text(pick(raw, "Age"), "PersonAgeLiteral", "Years") || text(raw, "Age"),
      occupation: text(raw, "Profession", "PersonProfession"),
      residence: a2aPlace(pick(raw, "Residence", "PersonResidence")),
      // Indexed by an archive volunteer from the document itself. Not
      // "high": the index is a transcription too, and one this app did
      // not watch being made.
      confidence: "medium",
      notes: "",
    });
  }

  if (persons.length === 0) return null;

  // ── Roles and relationships ───────────────────────────────────────

  const byRef = new Map(persons.map((p) => [p.ref, p]));
  const parentsOfPrincipal: Array<{ ref: string; parentOf: "bride" | "groom" | null }> = [];

  for (const rel of list(doc, "RelationEP").concat(list(source, "RelationEP"))) {
    if (!isObject(rel)) continue;
    const key = text(rel, "PersonKeyRef", "PersonKey");
    const ref = refByKey[key];
    if (!ref) continue;
    const person = byRef.get(ref);
    if (!person) continue;

    const { role, parentOf } = a2aRole(text(rel, "RelationType"));
    person.role = role;
    if (role === "father" || role === "mother") {
      parentsOfPrincipal.push({ ref, parentOf });
    }
  }

  const refWithRole = (role: PersonRole): string | null =>
    persons.find((p) => p.role === role)?.ref ?? null;

  const brideRef = refWithRole("bride");
  const groomRef = refWithRole("groom");
  // Who the parents on this document are parents OF, when the relation
  // did not say: the child on a birth record, the deceased on a death
  // record, the subject otherwise.
  const defaultChildRef =
    refWithRole("child") ?? refWithRole("deceased") ?? refWithRole("subject");

  const relationships: ExtractedRelationship[] = [];
  const seen = new Set<string>();
  const link = (
    kind: "parent_child" | "partner",
    person1Ref: string,
    person2Ref: string
  ) => {
    const dedupe = `${kind}:${person1Ref}:${person2Ref}`;
    if (person1Ref === person2Ref || seen.has(dedupe)) return;
    seen.add(dedupe);
    relationships.push({ kind, person1Ref, person2Ref, note: "" });
  };

  for (const { ref, parentOf } of parentsOfPrincipal) {
    const childRef =
      parentOf === "bride"
        ? brideRef
        : parentOf === "groom"
          ? groomRef
          : defaultChildRef;
    if (childRef) link("parent_child", childRef, ref);
  }

  if (brideRef && groomRef) link("partner", brideRef, groomRef);

  // The first person on a birth or death record with no explicit role is
  // its subject — an index that names one person and no relations is
  // common, and leaving them as "other" loses the only fact it carries.
  if (!persons.some((p) => p.role !== "other")) {
    persons[0].role =
      recordType === "death" || recordType === "burial" ? "deceased" : "subject";
  }

  const transcript = text(doc, "summary", "Summary");

  // Back through the normaliser, so a provider record is held to exactly
  // the same shape and the same caps as a transcribed one.
  return {
    record: normalizeExtractedRecord({
      recordType,
      recordDateRaw,
      placeText,
      archiveOrSource,
      registrationNumber,
      transcript,
      confidenceNote: "",
      persons,
      relationships,
    }) as ExtractedRecord,
    refByKey,
    archiveScan,
  };
}
