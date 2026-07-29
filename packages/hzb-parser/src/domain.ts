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
  rawRow: string[]; // preserved for debugging / audit
}

export interface Relation {
  id: number;
  person1: number;
  person2: number;
  type: RelationType;
  rawType: string; // original RELATIE column value
  // HUWELIJK column. Observed values in the real file: "H" = married,
  // "R" = ex-partner / divorced, "K" and "I" = rare variants (church /
  // informal?), "" = none. Only "H" and "R" carry meaning downstream:
  // "H" → marriage_flag, "R" → is_ended (migration 0037).
  marriage: "H" | "R" | "K" | "I" | "";
  marriagePlace: string;
  period: HazaDate;
  notes: string;
}

export interface Place {
  id: number;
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
  | "divorce"
  | "witness_baptism"
  | "alias"
  | "origin"
  | "other";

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
    //   RELATIE=11 → partner (2)        informal/historic partner
    //                                   (e.g. Maurits van Nassau's mistresses)
    //   RELATIE=12 → partner (2)        typically marriage=R = ex-partner /
    //                                   divorced; still a partner edge for
    //                                   layout, but UI can badge as "former"
    //   RELATIE="" + HUWELIJK=H → married (1)
    //   RELATIE="" otherwise     → child-of (3), the dominant empty case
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
      notes: resolveMemo(memoSection, cell(row, col.XMEMO)),
    });
  }

  return { relations, duplicateRowCount, orphans, unknownTypes };
}

function mapPlaatsen(table: HzbTable): Place[] {
  const col = indexColumns(table.columns);
  const nameCol = col.PLAATS ?? col.NAAM;
  const out: Place[] = [];
  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    out.push({ id, name: cell(row, nameCol).trim() });
  }
  return out;
}

// Maps Haza SOORT.ID (event-type code) → our EventKind enum. Ids are
// taken from the SOORT table observed in the sample file; values
// outside this map land in "other". Types that duplicate PERSOON /
// RELATIE fields are mapped to `null` so the caller drops them.
//
//   1 geboorte / 3 overlijden / 5 vermelding / 7 in leven /
//   11 doodgeboren / 13-23 various deaths / 26 huwelijk / 28-30
//   relatie begin/scheiding/einde — covered elsewhere or redundant.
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
    case 24: // ondertrouw
    case 25: // ondertrouw kerk
      return "marriage_banns";
    case 27: // huwelijk kerk — captured separately from civil marriage
      return "marriage_banns";
    case 29: // scheiding
      return "divorce";
    case 43: // vermelding alias
      return "alias";
    case 44: // vermelding beroep
      return "profession";
    case 45: // vermelding woonplaats
      return "residence";
    // Redundant with PERSOON/RELATIE — drop.
    case 1:  // geboorte
    case 3:  // overlijden
    case 5:  // vermelding (generic)
    case 7:  // in leven
    case 8:  // legitimatie — edge case, skip
    case 11: // doodgeboren
    case 13: case 14: case 15: case 16: case 17: case 18:
    case 19: case 20: case 21: case 22: case 23: // various deaths
    case 26: // huwelijk
    case 28: case 30: // relatie begin/einde
      return null;
    default:
      return "other";
  }
}

function mapVermelding(
  table: HzbTable,
  validPersonIds: Set<number>,
  validRelationIds: Set<number>
): LifeEvent[] {
  const col = indexColumns(table.columns);

  const out: LifeEvent[] = [];
  for (const row of table.rows) {
    const id = Number(cell(row, col.ID));
    if (!Number.isFinite(id)) continue;
    const soortId = Number(cell(row, col.SOORT));
    if (!Number.isFinite(soortId)) continue;
    const kind = eventKindForSoort(soortId);
    if (kind === null) continue; // redundant or uninteresting — drop

    const personRaw = cell(row, col.PERSOON).trim();
    const relationRaw = cell(row, col.RELATIE).trim();
    const personId = personRaw ? Number(personRaw) : NaN;
    const relationId = relationRaw ? Number(relationRaw) : NaN;

    const personMatch = Number.isFinite(personId) && validPersonIds.has(personId)
      ? personId
      : null;
    const relationMatch = Number.isFinite(relationId) && validRelationIds.has(relationId)
      ? relationId
      : null;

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
      specification: cell(row, col.SPECIFICATIE_1).trim(),
      ageAtEvent: Number.isFinite(age) ? age : null,
      isPrimary,
      info: cell(row, col.INFO).trim(),
    });
  }
  return out;
}

export function buildDomain(
  tables: HzbTable[],
  memoSection = ""
): ParseResult {
  const persoonTable = tables.find((t) => t.name === "PERSOON");
  const relatieTable = tables.find((t) => t.name === "RELATIE");
  const plaatsenTable = tables.find((t) => t.name === "PLAATSEN");
  const vermeldingTable = tables.find((t) => t.name === "VERMELDING");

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
  const events = vermeldingTable
    ? mapVermelding(vermeldingTable, validPersonIds, validRelationIds)
    : [];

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

  return { persons, relations, places, events, report, tables };
}
