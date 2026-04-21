import { cell, HzbTable, indexColumns } from "./tables.js";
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
  marriage: "H" | "";
  marriagePlace: string;
  period: HazaDate;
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

export interface ParseResult {
  persons: Person[];
  relations: Relation[];
  places: Place[];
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

function mapPersoon(table: HzbTable): {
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

    const name = cell(row, col.NAAM).trim();
    const firstName = cell(row, col.NAAM_F).trim();
    const middleName = cell(row, col.NAAM_M).trim();
    const surname = cell(row, col.NAAM_L).trim();
    const nickname = cell(row, col.ROEPNAAM).trim();
    const genderRaw = cell(row, col.GESLACHT).trim().toUpperCase();
    const gender: Person["gender"] =
      genderRaw === "M" || genderRaw === "V" ? (genderRaw as "M" | "V") : "";

    const person: Person = {
      id,
      name,
      firstName,
      middleName,
      surname,
      nickname,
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
      notes: cell(row, col.NOTITIES),
      isPlaceholder: isPlaceholderName(name),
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
  validPersonIds: Set<number>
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

export function buildDomain(tables: HzbTable[]): ParseResult {
  const persoonTable = tables.find((t) => t.name === "PERSOON");
  const relatieTable = tables.find((t) => t.name === "RELATIE");
  const plaatsenTable = tables.find((t) => t.name === "PLAATSEN");

  if (!persoonTable) throw new Error("Missing PERSOON table");
  if (!relatieTable) throw new Error("Missing RELATIE table");

  const {
    persons,
    duplicates: duplicatePersonIds,
    placeholders,
  } = mapPersoon(persoonTable);

  const validPersonIds = new Set(persons.map((p) => p.id));

  const {
    relations,
    duplicateRowCount,
    orphans,
    unknownTypes,
  } = mapRelatie(relatieTable, validPersonIds);

  const places = plaatsenTable ? mapPlaatsen(plaatsenTable) : [];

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

  return { persons, relations, places, report, tables };
}
