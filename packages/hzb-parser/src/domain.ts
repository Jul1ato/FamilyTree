import { cell, HzbTable, indexColumns, resolveMemo } from "./tables.js";
import { HazaDate, parseHazaDate } from "./dates.js";

// Canonical domain types. These are the stable shape downstream code
// (importer, web app) consumes. The raw Haza tables can evolve without
// breaking consumers.

export type RelationType = 1 | 2 | 3 | 9 | "other";
// 1 = married, 2 = partner, 3 = child-of (p1 is child of p2), 9 = lives-with

export interface Person {
  id: number;
  name: string;
  firstName: string;
  middleName: string;
  surname: string;
  nickname: string;
  gender: "M" | "V" | "";
  birthPlace: string;
  deathPlace: string;
  birth: HazaDate;
  death: HazaDate;
  alive: "J" | "N" | "";
  notes: string;
  isPlaceholder: boolean; // "N.N." or blank name
  // PERSOON.OVERLIJDEN = 'B' (251 persons in the real file): the value
  // in PERIODETOT is the *burial* date, not the date of death. We keep
  // the provenance flag but never reshuffle the date automatically —
  // silently moving a date between fields would skew the data. The
  // enrichment tool reports these so a human can decide.
  deathDateIsBurial: boolean;
  rawRow: string[]; // preserved for debugging / audit
}

export interface Relation {
  id: number;
  person1: number;
  person2: number;
  type: RelationType;
  rawType: string; // original RELATIE column value, keyed to SOORTRELATIE.ID
  // HUWELIJK column — the *ceremony* recorded for this relation, not its
  // status. Counts in the real file:
  //   "H" (2661) huwelijk        — civil marriage
  //   "K" (33)   huwelijk kerk   — church marriage only
  //   "I" (25)   ondertrouw      — banns / betrothal only
  //   "R" (28)   relatie         — an explicitly informal relationship
  //   ""  (19280)                — none recorded
  // "R" is NOT a divorce marker. It only ever co-occurs with RELATIE
  // 9 / 12 / 2 (samenwonend, LAT, partner) and says "this was never a
  // marriage". Reading it as "ended" mislabeled 22 live relationships;
  // see partnerRelationshipTypeFor and the importer's is_ended rule.
  marriage: "H" | "R" | "K" | "I" | "";
  marriagePlace: string;
  period: HazaDate;     // RELATIE.PERIODE — start (marriage) date
  // RELATIE.PERIODETOT — the date the relationship ended. 68 rows in the
  // real file, every one of them also backed by a scheiding (soort 29)
  // or relatie-einde (soort 30) event. Never read before this parser
  // version, so 68 divorces/separations were invisible.
  periodEnd: HazaDate;
  notes: string;
}

// A place from the PLAATSEN master list. Deliberately has no id: the
// PLAATSEN table has no ID column at all (its first column is PLAATS,
// the name). An earlier version read `col.ID` — which is `undefined` —
// and gave all 2,533 rows the id 0, so the importer's dedupe-by-source-id
// kept exactly one of them.
export interface Place {
  name: string;
}

export interface QualityReport {
  declaredPersonCount: number;
  parsedPersonCount: number;
  duplicatePersonIds: Array<{ id: number; kept: string; dropped: string }>;
  duplicateRelationRows: number;

  declaredRelationCount: number;
  parsedRelationCount: number;
  orphanRelations: Array<{ id: number; missingPerson: number }>;

  personsWithManyParents: Array<{ id: number; parentCount: number }>;
  placeholders: number;

  unknownRelationTypes: Record<string, number>;
}

// Life events extracted from the Haza VERMELDING table. Each row is a
// timeline entry for a person (or relation) — baptism, burial,
// profession change, residence move, divorce, witness role, etc.
// Redundant-with-PERSOON/RELATIE types (geboorte, overlijden, huwelijk,
// relatie begin/einde) are dropped during extraction so downstream
// consumers don't need to de-dupe.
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

// Partner relationship types, mirroring the `partner_relationship_type`
// Postgres enum from migration 0043. Keep the two in lockstep.
export type PartnerRelationshipType =
  | "married"
  | "church_married"
  | "betrothed"
  | "partnership"
  | "living_together"
  | "lat"
  | "extramarital"
  | "other";

/**
 * Derive a partner relationship type from the two Haza source columns.
 *
 * Shared by the importer (fresh seed) and the enrichment tool (fill-only
 * backfill of an existing tree) so both can never disagree.
 *
 * HUWELIJK records the ceremony and wins when it names one: H = civil
 * marriage, K = church marriage, I = banns/betrothal. Otherwise RELATIE
 * (a SOORTRELATIE.ID) carries the semantics: 1 "is gehuwd met",
 * 2 "is partner van", 9 "woont samen met", 10 "heeft een homofiele
 * relatie met", 11 "heeft een buitenechtelijke relatie met",
 * 12 "heeft een LAT-relatie met". HUWELIJK=R ("relatie") is the last
 * resort — it only says the relation was never a marriage.
 *
 * Returns null when the source records nothing usable. Null means "never
 * recorded" downstream, which is the only state enrichment may fill.
 */
export function partnerRelationshipTypeFor(
  rawType: string,
  marriage: Relation["marriage"]
): PartnerRelationshipType | null {
  if (marriage === "H") return "married";
  if (marriage === "K") return "church_married";
  if (marriage === "I") return "betrothed";

  switch (rawType.trim()) {
    case "1":
      return "married";
    case "2":
    case "10":
      return "partnership";
    case "9":
      return "living_together";
    case "11":
      return "extramarital";
    case "12":
      return "lat";
  }

  if (marriage === "R") return "partnership";
  return null;
}

// Raw source codes preserved alongside the mapped enum, so an audit can
// always trace a stored type back to the .hzb without re-parsing.
export function relationshipTypeRaw(
  rawType: string,
  marriage: Relation["marriage"]
): string {
  return `RELATIE=${rawType.trim()};HUWELIJK=${marriage}`;
}

// A relationship ending recorded only as a VERMELDING soort-30
// ("relatie einde") row. Not an event kind of its own — it maps onto the
// relation's end date, exactly like RELATIE.PERIODETOT does.
export interface RelationEnd {
  relationId: number;
  date: HazaDate;
  placeText: string;
}

export interface LifeEvent {
  id: number;
  personId: number | null;      // VERMELDING.PERSOON, resolved against valid persons
  relationId: number | null;    // VERMELDING.RELATIE, resolved against valid relations
  kind: EventKind;
  date: HazaDate;
  dateEnd: HazaDate;            // VERMELDING.DATUM_2 — end of a date range
  placeText: string;            // VERMELDING.PLAATS as a free string
  area: string;                 // VERMELDING.OMGEVING — street / area
  houseNumber: string;          // VERMELDING.NUMMER
  profession: string;           // VERMELDING.BEROEP snapshot
  residence: string;            // VERMELDING.WOONPLAATS snapshot
  specification: string;        // VERMELDING.SPECIFICATIE_1 — qualifier (denomination, court, etc)
  ageAtEvent: number | null;    // VERMELDING.LEEFTIJD, if parseable
  isPrimary: boolean;           // true if HOOFD_BEROEP="J" (profession kind) or HOOFD_WOONPLAATS="J" (residence kind)
  info: string;                 // VERMELDING.INFO free text
}

export interface ParseResult {
  persons: Person[];
  relations: Relation[];
  places: Place[];
  events: LifeEvent[];
  // Endings recorded only as soort-30 rows (9 in the real file).
  relationEnds: RelationEnd[];
  // SOORTRELATIE.ID → its Dutch label ("is gehuwd met", "heeft een
  // LAT-relatie met", …). Used by the enrichment report so a proposed
  // relationship_type can be shown next to the source wording.
  relationTypeLabels: Record<string, string>;
  report: QualityReport;
  tables: HzbTable[]; // kept for further extraction (sources, occupations)
}

const PLACEHOLDER_RE = /^N\.N\.?(\s|$)/i;

function isPlaceholderName(name: string): boolean {
  const n = name.trim();
  if (!n) return true;
  if (n === "N.N." || n === "N.N") return true;
  return PLACEHOLDER_RE.test(n);
}

// Surname particle alternation, longest-first so "van der" wins over "van".
// Applied case-insensitively; the canonical form is lowercase. Covers Dutch
// tussenvoegsels plus the French/German particles observed in the real
// dataset (du, le, de la, von).
const SURNAME_PARTICLE_RE =
  /^(.+),\s*(van der|van den|van 't|van de|in 't|in de|bij de|de la|'t|den|der|ten|ter|van|de|du|le|von)$/i;

export function normalizeSurname(raw: string): {
  surname: string;
  changed: boolean;
} {
  const m = raw.match(SURNAME_PARTICLE_RE);
  if (!m) return { surname: raw, changed: false };
  const base = m[1].trim();
  const particle = m[2].toLowerCase();
  return { surname: `${particle} ${base}`, changed: true };
}

function rewriteNameSurname(
  name: string,
  oldSurname: string,
  newSurname: string
): string {
  if (!name || !oldSurname) return name;
  // Primary: the raw "inverted" form (e.g. "Groot, de") appears in the
  // full name — swap in the canonical.
  if (name.includes(oldSurname)) {
    return name.replace(oldSurname, newSurname);
  }
  // Fallback: the name already has the particle in canonical position but
  // with non-canonical capitalization (e.g. `name = "Jan Du Boy"` when the
  // raw surname was "Boy, Du"). Normalize to the lowercase particle form.
  const iRe = new RegExp(escapeRegex(newSurname), "i");
  if (iRe.test(name)) return name.replace(iRe, newSurname);
  return name;
}

// Strict nickname extractor. Parenthesized tokens are only promoted to the
// nickname column when they look unambiguously like a personal first name:
// single capitalized word, letters/apostrophe/hyphen only, 2-31 chars, not
// a known non-name noun, and not already recorded as first/middle. We err
// on the side of leaving data alone — a missed cleanup is a minor UI blemish,
// but a mis-promoted "(Academisch Ziekenhuis)" would pollute the nickname.
const NICKNAME_RE = /\(([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'\-]{1,30})\)/;

const NICKNAME_DENYLIST = new Set([
  "amsterdam",
  "kerk",
  "begraafplaats",
  "ziekenhuis",
  "unie",
  "bureau",
  "aannemerij",
  "school",
  "hof",
  "straat",
  "laan",
  "plein",
  "huis",
  "ambon",
  "ameland",
]);

function findNicknameCandidate(s: string): string | null {
  if (!s) return null;
  const m = s.match(NICKNAME_RE);
  if (!m) return null;
  const candidate = m[1];
  if (/\d/.test(candidate)) return null;
  if (NICKNAME_DENYLIST.has(candidate.toLowerCase())) return null;
  return candidate;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractNickname(
  name: string,
  firstName: string,
  middleName: string,
  existingNickname: string
): {
  name: string;
  firstName: string;
  middleName: string;
  nickname: string;
  changed: boolean;
} {
  if (existingNickname !== "") {
    return {
      name,
      firstName,
      middleName,
      nickname: existingNickname,
      changed: false,
    };
  }
  const candidate =
    findNicknameCandidate(name) ??
    findNicknameCandidate(firstName) ??
    findNicknameCandidate(middleName);
  if (!candidate) {
    return { name, firstName, middleName, nickname: "", changed: false };
  }
  const lc = candidate.toLowerCase();
  if (lc === firstName.toLowerCase() || lc === middleName.toLowerCase()) {
    return { name, firstName, middleName, nickname: "", changed: false };
  }
  const targeted = new RegExp(`\\s*\\(${escapeRegex(candidate)}\\)\\s*`, "g");
  const strip = (s: string) =>
    s.replace(targeted, " ").replace(/\s+/g, " ").trim();
  return {
    name: strip(name),
    firstName: strip(firstName),
    middleName: strip(middleName),
    nickname: candidate,
    changed: true,
  };
}

function mapPersoon(table: HzbTable, memoSection: string): {
  persons: Person[];
  duplicates: Array<{ id: number; kept: string; dropped: string }>;
  placeholders: number;
} {
  const col = indexColumns(table.columns);
  const byId = new Map<number, Person>();
  const duplicates: Array<{ id: number; kept: string; dropped: string }> = [];
  let placeholders = 0;

  for (const row of table.rows) {
    const idStr = cell(row, col.ID);
    if (!idStr) continue;
    const id = Number(idStr);
    if (!Number.isFinite(id)) continue;

    const rawName = cell(row, col.NAAM).trim();
    const rawFirst = cell(row, col.NAAM_F).trim();
    const rawMiddle = cell(row, col.NAAM_M).trim();
    const rawSurname = cell(row, col.NAAM_L).trim();
    const rawNickname = cell(row, col.ROEPNAAM).trim();
    const genderRaw = cell(row, col.GESLACHT).trim().toUpperCase();
    const gender: Person["gender"] =
      genderRaw === "M" || genderRaw === "V" ? (genderRaw as "M" | "V") : "";

    // Normalize Dutch surname particles: "Groot, de" → "de Groot". Rewrite
    // the full `name` column in lockstep only if it contains the raw surname
    // verbatim — otherwise we don't know where to splice the particle and
    // prefer leaving `name` alone over corrupting it.
    const surnameFix = normalizeSurname(rawSurname);
    const nameAfterSurname = surnameFix.changed
      ? rewriteNameSurname(rawName, rawSurname, surnameFix.surname)
      : rawName;

    // Move bracketed nicknames out of the name fields into `nickname`.
    // Strict matcher — see extractNickname.
    const nickFix = extractNickname(
      nameAfterSurname,
      rawFirst,
      rawMiddle,
      rawNickname
    );

    const person: Person = {
      id,
      name: nickFix.name,
      firstName: nickFix.firstName,
      middleName: nickFix.middleName,
      surname: surnameFix.surname,
      nickname: nickFix.nickname,
      gender,
      birthPlace: cell(row, col.GEBOORTEPLAATS).trim(),
      deathPlace: cell(row, col.OVERLIJDENSPLAATS).trim(),
      // Dates live in PERIODE (birth) / PERIODETOT (death) as Haza-packed
      // integers. The GEBOORTE / OVERLIJDEN columns are status flags
      // ("G" = birth known, "O" = death known, blank = unknown) — NOT
      // dates. Earlier versions of this parser mis-mapped those flags
      // into the birth/death fields, producing display artefacts like
      // "b. G".
      birth: parseHazaDate(cell(row, col.PERIODE)),
      death: parseHazaDate(cell(row, col.PERIODETOT)),
      alive: (cell(row, col.INLEVEN).trim() as Person["alive"]) || "",
      // Long free text lives in the memo blob at the end of the file;
      // XMEMO holds an "offset:length" pointer to it. NOTITIES is inline
      // text (empty in every file observed so far) — prefer it if present.
      notes:
        cell(row, col.NOTITIES).trim() ||
        resolveMemo(memoSection, cell(row, col.XMEMO)),
      isPlaceholder: isPlaceholderName(nickFix.name),
      deathDateIsBurial: cell(row, col.OVERLIJDEN).trim().toUpperCase() === "B",
      rawRow: row,
    };

    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, person);
      if (person.isPlaceholder) placeholders++;
      continue;
    }

    // Duplicate ID: prefer the entry with real content. "Real content"
    // means a non-placeholder name and/or a known gender. This matches the
    // fix from the prior POC (keep entry with non-empty name over blank).
    const existingScore = scorePerson(existing);
    const newScore = scorePerson(person);
    if (newScore > existingScore) {
      duplicates.push({
        id,
        kept: person.name || "(blank)",
        dropped: existing.name || "(blank)",
      });
      if (existing.isPlaceholder && !person.isPlaceholder) placeholders--;
      else if (!existing.isPlaceholder && person.isPlaceholder) placeholders++;
      byId.set(id, person);
    } else {
      duplicates.push({
        id,
        kept: existing.name || "(blank)",
        dropped: person.name || "(blank)",
      });
    }
  }

  return {
    persons: Array.from(byId.values()).sort((a, b) => a.id - b.id),
    duplicates,
    placeholders,
  };
}

function scorePerson(p: Person): number {
  let s = 0;
  if (!p.isPlaceholder) s += 4;
  if (p.gender) s += 2;
  if (p.birthPlace || p.deathPlace) s += 1;
  if (p.notes) s += 1;
  return s;
}

function mapRelatie(
  table: HzbTable,
  validPersonIds: Set<number>,
  memoSection: string
): {
  relations: Relation[];
  duplicateRowCount: number;
  orphans: Array<{ id: number; missingPerson: number }>;
  unknownTypes: Record<string, number>;
} {
  const col = indexColumns(table.columns);
  const seen = new Set<string>();
  const relations: Relation[] = [];
  const orphans: Array<{ id: number; missingPerson: number }> = [];
  const unknownTypes: Record<string, number> = {};
  let duplicateRowCount = 0;

  // The RELATIE table models parent-child as two rows (child→father,
  // child→mother), both with RELATIE="3" and the first person being the
  // child. This matches the prior POC's `[child, parent, 3]` convention.

  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    const p1 = Number(cell(row, col.PERSOON1));
    const p2 = Number(cell(row, col.PERSOON2));
    if (!Number.isFinite(p1) || !Number.isFinite(p2)) continue;

    const rawType = cell(row, col.RELATIE).trim();
    const marriage = cell(row, col.HUWELIJK).trim() as Relation["marriage"];
    const marriagePlace = cell(row, col.HUWELIJKSPLAATS).trim();

    // Infer type: the RELATIE column is sometimes blank. In that case use
    // HUWELIJK=H to mean married(1); otherwise if the same pair appears
    // twice in a parent-child pattern we'd treat it as child-of.
    // Observed: RELATIE="1" when HUWELIJK="H" and the relation is between
    // two adults; RELATIE="3" when it's a child-of link; blank otherwise.
    // But in the observed data, RELATIE column appears empty and the row
    // contains only HUWELIJK="H" or empty. We therefore fall back to
    // inferring from HUWELIJK + the sequence/context.
    //
    // Practical rule (matches the sampled data):
    //   - HUWELIJK="H" → married (1)
    //   - otherwise, it's a child→parent link (3)
    // This matches the crmn111 POC's mapping strategy.
    // Relation type mapping, confirmed by inspecting the real file:
    //   RELATIE=1  → married (1)        HUWELIJK=H
    //   RELATIE=2  → partner (2)
    //   RELATIE=3  → child-of (3)       (p1 is child of p2)
    //   RELATIE=9  → lives-with (9)
    //   RELATIE=11 → partner (2)        "heeft een buitenechtelijke relatie
    //                                   met" — extramarital, still live
    //   RELATIE=12 → partner (2)        "heeft een LAT-relatie met" — living
    //                                   apart together. An ACTIVE relationship;
    //                                   an earlier reading of this code (and of
    //                                   HUWELIJK=R) as "divorced" wrongly ended
    //                                   22 live relations.
    //   RELATIE="" + HUWELIJK=H → married (1)
    //   RELATIE="" otherwise     → child-of (3), the dominant empty case
    //
    // Note this `type` is only about graph shape (partner / child-of /
    // lives-with). The richer married-vs-LAT-vs-cohabiting distinction is
    // a separate axis — see partnerRelationshipTypeFor.
    let type: RelationType;
    if (rawType === "1") type = 1;
    else if (rawType === "2") type = 2;
    else if (rawType === "3") type = 3;
    else if (rawType === "9") type = 9;
    else if (rawType === "11") type = 2;
    else if (rawType === "12") type = 2;
    else if (marriage === "H") type = 1;
    else if (rawType === "") type = 3;
    else {
      type = "other";
      unknownTypes[rawType] = (unknownTypes[rawType] ?? 0) + 1;
    }

    const key = `${Math.min(p1, p2)}|${Math.max(p1, p2)}|${type}`;
    // For parent-child (type 3) the direction matters (child → parent),
    // so include order in the dedupe key.
    const dedupeKey = type === 3 ? `${p1}|${p2}|3` : key;
    if (seen.has(dedupeKey)) {
      duplicateRowCount++;
      continue;
    }
    seen.add(dedupeKey);

    if (!validPersonIds.has(p1)) orphans.push({ id, missingPerson: p1 });
    if (!validPersonIds.has(p2)) orphans.push({ id, missingPerson: p2 });

    relations.push({
      id,
      person1: p1,
      person2: p2,
      type,
      rawType,
      marriage,
      marriagePlace,
      period: parseHazaDate(cell(row, col.PERIODE)),
      periodEnd: parseHazaDate(cell(row, col.PERIODETOT)),
      notes: resolveMemo(memoSection, cell(row, col.XMEMO)),
    });
  }

  return { relations, duplicateRowCount, orphans, unknownTypes };
}

// PLAATSEN is a name-keyed master list — there is no ID column (the
// columns are PLAATS, VOORZ, LOKAAL, AFKORTING, POSTCODE, …). Names are
// therefore the identity, and duplicates collapse.
function mapPlaatsen(table: HzbTable): Place[] {
  const col = indexColumns(table.columns);
  const nameCol = col.PLAATS ?? col.NAAM;
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const row of table.rows) {
    const name = cell(row, nameCol).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name });
  }
  return out;
}

// SOORTRELATIE.ID → label ("is gehuwd met", "woont samen met", …).
function mapSoortRelatie(table: HzbTable): Record<string, string> {
  const col = indexColumns(table.columns);
  const out: Record<string, string> = {};
  for (const row of table.rows) {
    const id = cell(row, col.ID).trim();
    const label = cell(row, col.RELATIE).trim();
    if (id && label) out[id] = label;
  }
  return out;
}

// SOORT.ID → label ("verongelukt", "huwelijksgetuige", …). Used to give
// otherwise-unlabeled event rows a human-readable specification.
function mapSoortNames(table: HzbTable): Map<number, string> {
  const col = indexColumns(table.columns);
  const out = new Map<number, string>();
  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    const label = cell(row, col.SOORT).trim();
    if (label) out.set(id, label);
  }
  return out;
}

// Maps Haza SOORT.ID (event-type code) → our EventKind enum. Ids are
// taken from the SOORT table observed in the sample file; values
// outside this map land in "other". Types that duplicate PERSOON /
// RELATIE fields are mapped to `null` so the caller drops them.
//
//   1 geboorte / 3 overlijden / 5 vermelding / 7 in leven / 26 huwelijk
//   / 28 relatie begin — covered by PERSOON / RELATIE columns.
//   30 relatie einde is dropped as an *event* but harvested separately
//   into ParseResult.relationEnds, since it maps onto the relation's
//   end date rather than onto a timeline row.
//
// Everything else maps into a clean enum value.
function eventKindForSoort(soortId: number): EventKind | null {
  switch (soortId) {
    case 2: // doop
      return "baptism";
    case 4: // begraven
      return "burial";
    case 12: // crematie
      return "cremation";
    case 6: // doopgetuige
      return "witness_baptism";
    case 10: // herkomst
      return "origin";
    case 11: // doodgeboren
      return "stillborn";
    // 13-23: verongelukt, gesneuveld, vermoord, verdronken, vermist,
    // zelfmoord, terechtgesteld, jong overleden, ongehuwd overleden,
    // aangifte overlijden, doodverklaard. The manner of death exists
    // nowhere else in the model — PERSOON only stores a date and place.
    // The specific SOORT label is carried in `specification`.
    case 13: case 14: case 15: case 16: case 17: case 18:
    case 19: case 20: case 21: case 22: case 23:
      return "death_circumstance";
    case 24: // ondertrouw
    case 25: // ondertrouw kerk
      return "marriage_banns";
    case 27: // huwelijk kerk — the ceremony, NOT the banns (24/25)
      return "church_wedding";
    case 29: // scheiding
      return "divorce";
    case 31: // huwelijksgetuige
      return "marriage_witness";
    case 43: // vermelding alias
      return "alias";
    case 44: // vermelding beroep
      return "profession";
    case 45: // vermelding woonplaats
      return "residence";
    // Redundant with PERSOON/RELATIE, or handled out-of-band — drop.
    case 1:  // geboorte
    case 3:  // overlijden
    case 5:  // vermelding (generic)
    case 7:  // in leven
    case 8:  // legitimatie — edge case, skip
    case 26: // huwelijk
    case 28: // relatie begin
    case 30: // relatie einde — harvested into relationEnds instead
      return null;
    default:
      return "other";
  }
}

// Kinds whose own label says nothing specific, so the SOORT name is
// folded into `specification` to make the timeline row readable
// ("Gebeurtenis · aangifte geboorte", "Omstandigheden overlijden ·
// verdronken").
const KINDS_NEEDING_SOORT_LABEL = new Set<EventKind>([
  "other",
  "death_circumstance",
]);

// Witness rows name the witness in VERMELDING.NAAM rather than pointing
// at a person row — all 174 doopgetuige and all 29 huwelijksgetuige rows
// in the real file carry one. Without it the row is content-free.
const WITNESS_KINDS = new Set<EventKind>(["witness_baptism", "marriage_witness"]);

// Compose the stored `specification` from the source qualifier plus,
// where the row would otherwise be unlabeled, the SOORT name or the
// witness name. Lossless: every non-empty source part survives.
function specificationFor(
  kind: EventKind,
  rawSpecification: string,
  soortName: string,
  personName: string
): string {
  const parts: string[] = [];
  if (WITNESS_KINDS.has(kind) && personName) parts.push(personName);
  else if (KINDS_NEEDING_SOORT_LABEL.has(kind) && soortName) parts.push(soortName);
  if (rawSpecification) parts.push(rawSpecification);
  return parts.join(" · ");
}

function mapVermelding(
  table: HzbTable,
  validPersonIds: Set<number>,
  validRelationIds: Set<number>,
  soortNames: Map<number, string>,
  memoSection: string
): { events: LifeEvent[]; relationEnds: RelationEnd[] } {
  const col = indexColumns(table.columns);

  // Some rows attach to another VERMELDING row instead of directly to a
  // person: all 174 doopgetuige rows have blank PERSOON/RELATIE and a
  // HOORTBIJ pointing at the baptism they witnessed. Without following
  // that link they resolve to nothing and get dropped as orphans, which
  // is why the witness_baptism kind has always been empty despite the
  // source naming every witness.
  const endpointById = new Map<number, { person: number | null; relation: number | null }>();
  const hoortBijById = new Map<number, number>();
  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    endpointById.set(id, {
      person: resolveRef(cell(row, col.PERSOON), validPersonIds),
      relation: resolveRef(cell(row, col.RELATIE), validRelationIds),
    });
    const parent = Number(cell(row, col.HOORTBIJ).trim());
    if (Number.isFinite(parent) && parent > 0) hoortBijById.set(id, parent);
  }

  // Walk HOORTBIJ until an endpoint is found. Bounded and cycle-guarded:
  // the column is user-editable and nothing in the format forbids a loop.
  function inheritedEndpoint(id: number): { person: number | null; relation: number | null } {
    const seen = new Set<number>([id]);
    let cursor = hoortBijById.get(id);
    for (let hop = 0; cursor !== undefined && hop < 4; hop++) {
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const endpoint = endpointById.get(cursor);
      if (endpoint && (endpoint.person !== null || endpoint.relation !== null)) {
        return endpoint;
      }
      cursor = hoortBijById.get(cursor);
    }
    return { person: null, relation: null };
  }

  const out: LifeEvent[] = [];
  const relationEnds: RelationEnd[] = [];
  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    const soortId = Number(cell(row, col.SOORT));
    if (!Number.isFinite(soortId)) continue;

    // soort 30 "relatie einde" is not a timeline row — it is the end
    // date of the relation itself. Harvest it before the kind filter.
    if (soortId === 30) {
      const endRelation = Number(cell(row, col.RELATIE).trim());
      if (Number.isFinite(endRelation) && validRelationIds.has(endRelation)) {
        relationEnds.push({
          relationId: endRelation,
          date: parseHazaDate(cell(row, col.DATUM)),
          placeText: cell(row, col.PLAATS).trim(),
        });
      }
      continue;
    }

    const kind = eventKindForSoort(soortId);
    if (kind === null) continue; // redundant or uninteresting — drop

    const own = endpointById.get(id) ?? { person: null, relation: null };
    const { person: personMatch, relation: relationMatch } =
      own.person !== null || own.relation !== null ? own : inheritedEndpoint(id);

    // At least one endpoint must resolve; orphaned events get dropped
    // (matches how orphan relations are handled upstream).
    if (personMatch === null && relationMatch === null) continue;

    const ageRaw = cell(row, col.LEEFTIJD).trim();
    const age = ageRaw ? Number(ageRaw) : NaN;

    // Primary flag: HOOFD_BEROEP marks profession as the primary one,
    // HOOFD_WOONPLAATS marks residence as primary. Both columns carry
    // "J" when set. Track a single bool keyed off the event's kind.
    const hoofdBeroep = cell(row, col.HOOFD_BEROEP).trim() === "J";
    const hoofdWoon = cell(row, col.HOOFD_WOONPLAATS).trim() === "J";
    const isPrimary =
      (kind === "profession" && hoofdBeroep) ||
      (kind === "residence" && hoofdWoon);

    out.push({
      id,
      personId: personMatch,
      relationId: relationMatch,
      kind,
      date: parseHazaDate(cell(row, col.DATUM)),
      dateEnd: parseHazaDate(cell(row, col.DATUM_2)),
      placeText: cell(row, col.PLAATS).trim(),
      area: cell(row, col.OMGEVING).trim(),
      houseNumber: cell(row, col.NUMMER).trim(),
      profession: cell(row, col.BEROEP).trim(),
      residence: cell(row, col.WOONPLAATS).trim(),
      specification: specificationFor(
        kind,
        cell(row, col.SPECIFICATIE_1).trim(),
        soortNames.get(soortId) ?? "",
        cell(row, col.NAAM).trim()
      ),
      ageAtEvent: Number.isFinite(age) ? age : null,
      isPrimary,
      // INFO is a memo pointer ("offset:length") into the trailing memo
      // blob, exactly like PERSOON.XMEMO — not inline text. Storing the
      // pointer verbatim put strings like "1553:39" in the timeline
      // instead of the user's own sentence ("Rouwdienst om 11.30 uur in
      // de Ned. Herv. Kerk…"). Falls back to the literal cell for any
      // file that does store text inline.
      info: resolveMemoOrLiteral(memoSection, cell(row, col.INFO)),
    });
  }
  return { events: out, relationEnds };
}

// A VERMELDING FK cell: blank, "0" and ids we didn't keep all mean
// "no endpoint here".
function resolveRef(raw: string, valid: Set<number>): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && valid.has(n) ? n : null;
}

const MEMO_POINTER_RE = /^\d+:\d+$/;

function resolveMemoOrLiteral(memoSection: string, raw: string): string {
  const trimmed = raw.trim();
  if (!MEMO_POINTER_RE.test(trimmed)) return trimmed;
  return resolveMemo(memoSection, trimmed);
}

export function buildDomain(
  tables: HzbTable[],
  memoSection = ""
): ParseResult {
  const persoonTable = tables.find((t) => t.name === "PERSOON");
  const relatieTable = tables.find((t) => t.name === "RELATIE");
  const plaatsenTable = tables.find((t) => t.name === "PLAATSEN");
  const vermeldingTable = tables.find((t) => t.name === "VERMELDING");
  const soortTable = tables.find((t) => t.name === "SOORT");
  const soortRelatieTable = tables.find((t) => t.name === "SOORTRELATIE");

  if (!persoonTable) throw new Error("Missing PERSOON table");
  if (!relatieTable) throw new Error("Missing RELATIE table");

  const {
    persons,
    duplicates: duplicatePersonIds,
    placeholders,
  } = mapPersoon(persoonTable, memoSection);

  const validPersonIds = new Set(persons.map((p) => p.id));

  const {
    relations,
    duplicateRowCount,
    orphans,
    unknownTypes,
  } = mapRelatie(relatieTable, validPersonIds, memoSection);

  const places = plaatsenTable ? mapPlaatsen(plaatsenTable) : [];

  // Life events — the VERMELDING table. Filtered to non-redundant kinds
  // and to rows that resolve to a valid person or relation.
  const validRelationIds = new Set(relations.map((r) => r.id));
  const soortNames = soortTable ? mapSoortNames(soortTable) : new Map<number, string>();
  const { events, relationEnds } = vermeldingTable
    ? mapVermelding(
        vermeldingTable,
        validPersonIds,
        validRelationIds,
        soortNames,
        memoSection
      )
    : { events: [] as LifeEvent[], relationEnds: [] as RelationEnd[] };
  const relationTypeLabels = soortRelatieTable
    ? mapSoortRelatie(soortRelatieTable)
    : {};

  // Flag persons with >2 biological/child-of parents. These are real in
  // the source (unfinished merges) — we preserve them all, but downstream
  // renderers must cap at 2 before feeding relatives-tree.
  const parentCount = new Map<number, number>();
  for (const r of relations) {
    if (r.type === 3) {
      parentCount.set(r.person1, (parentCount.get(r.person1) ?? 0) + 1);
    }
  }
  const personsWithManyParents: Array<{ id: number; parentCount: number }> = [];
  for (const [id, count] of parentCount) {
    if (count > 2) personsWithManyParents.push({ id, parentCount: count });
  }
  personsWithManyParents.sort((a, b) => b.parentCount - a.parentCount);

  const report: QualityReport = {
    declaredPersonCount: persoonTable.declaredRowCount,
    parsedPersonCount: persons.length,
    duplicatePersonIds,
    duplicateRelationRows: duplicateRowCount,

    declaredRelationCount: relatieTable.declaredRowCount,
    parsedRelationCount: relations.length,
    orphanRelations: orphans,

    personsWithManyParents,
    placeholders,
    unknownRelationTypes: unknownTypes,
  };

  return {
    persons,
    relations,
    places,
    events,
    relationEnds,
    relationTypeLabels,
    report,
    tables,
  };
}
