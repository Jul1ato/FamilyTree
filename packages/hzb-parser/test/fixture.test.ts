import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHzbBuffer } from "../src/index.js";
import { partnerRelationshipTypeFor } from "../src/domain.js";

// Hand-built tiny .hzb: 16-byte binary prefix + a handful of tables with
// the quirks we care about:
//   - duplicate person ID (one has blank name → must be dropped)
//   - duplicate relation row (must be deduped)
//   - N.N. placeholder person (must be flagged)
//   - person with 3 parents (must be flagged, not dropped)
//   - PERSOON.OVERLIJDEN='B' (stored death date is really a burial date)
//   - every HUWELIJK / RELATIE combination that maps to a relationship
//     type, including the two (RELATIE=12, HUWELIJK=R) an earlier
//     version misread as "divorced"
//   - RELATIE.PERIODETOT, which was never read at all
//   - VERMELDING rows for each newly surfaced event kind, plus an INFO
//     memo pointer that has to be resolved against the memo blob
//   - PLAATSEN, which has no ID column

const PERSOON_COLUMNS = [
  "ID", "NAAM", "NAAM_F", "NAAM_F_SND", "NAAM_M", "NAAM_M_SND", "NAAM_L",
  "NAAM_L_SND", "NAAM_T", "NAAM_FMT", "ROEPNAAM", "GESLACHT", "NOTITIES",
  "XMEMO", "PERIODE", "PERIODE_2", "PERIODETOT", "PERIODETOT_2", "EIGENCODE",
  "KLEUR", "BEGINDATUM", "WEDUWEDATUM", "KINDERENDATUM", "ERFGENAMENDATUM",
  "EINDDATUM", "PERS_NUMMER", "SOORT_PERS_NUMMER", "IDSTAT", "CHANGED",
  "USERID", "Z_REC_FLAG", "GEBOORTEPLAATS", "OVERLIJDENSPLAATS", "GEBOORTE",
  "OVERLIJDEN", "INLEVEN", "PRIVACY_MELDING", "PRIVACY_VERIFICATIE",
  "PRIVACY_TOESTEMMING", "HUIDIG_ADRES", "FAVORIET", "IS_MERGED", "HTML_DATUM",
  "TELEFOON1", "TELEFOON2", "EMAIL", "HUIDIG_ADRES_DATUM", "SORTEERSLEUTEL",
];

const RELATIE_COLUMNS = [
  "ID", "PERSOON1", "PERSOON1_WS", "PERSOON1_SEQ", "PERSOON2", "PERSOON2_WS",
  "PERSOON2_SEQ", "RELATIE", "XMEMO", "EIGENCODE", "KINDERTAL", "IDSTAT",
  "CHANGED", "USERID", "Z_REC_FLAG", "FAVORIET", "PERIODE", "PERIODE_2",
  "PERIODETOT", "PERIODETOT_2", "HUWELIJKSPLAATS", "HUWELIJK", "IS_MERGED",
  "NOTITIES",
];

// The real VERMELDING table has 58 columns; the parser looks them up by
// name, so a fixture only needs the ones it reads.
const VERMELDING_COLUMNS = [
  "ID", "SOORT", "SPECIFICATIE_1", "NAAM", "PERSOON", "RELATIE", "BEROEP",
  "WOONPLAATS", "LEEFTIJD", "DATUM", "DATUM_2", "PLAATS", "INFO", "OMGEVING",
  "NUMMER", "HOOFD_BEROEP", "HOOFD_WOONPLAATS", "HOORTBIJ",
];

const SOORT_COLUMNS = ["ID", "SOORT"];
const SOORTRELATIE_COLUMNS = ["ID", "RELATIE"];
const PLAATSEN_COLUMNS = ["PLAATS", "VOORZ", "JURISDICTIE"];

function csvRow(columns: string[], values: Record<string, string>): string {
  return columns
    .map((c) => {
      const v = values[c] ?? "";
      return v.includes(",") || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v;
    })
    .join(",");
}

function table(
  name: string,
  columns: string[],
  rows: Array<Record<string, string>>
): string[] {
  return [
    `${name},${String(rows.length).padStart(10, "0")},"01-01-2026 00:00:00",${columns.join(",")}`,
    ...rows.map((r) => csvRow(columns, r)),
  ];
}

// Haza packs dates into a 32-bit integer: year<<14 | month<<10 | day<<5
// | precision flag. See src/dates.ts.
function packDate(year: number, month = 0, day = 0): string {
  return String((year << 14) | (month << 10) | (day << 5) | 2);
}

const MEMO_TEXT = "Rouwdienst om 11.30 uur in de Ned. Herv. Kerk.";
const MEMO_POINTER = `0:${MEMO_TEXT.length}`;

function buildFixture(): Buffer {
  const persons = [
    // 1: child with 3 parents
    { ID: "1", NAAM: "Kid Test", NAAM_F: "Kid", NAAM_L: "Test", GESLACHT: "M", GEBOORTE: "G", INLEVEN: "J" },
    // 2, 3: two parents
    { ID: "2", NAAM: "Dad", NAAM_F: "Dad", GESLACHT: "M", GEBOORTE: "G", INLEVEN: "J" },
    { ID: "3", NAAM: "Mum", NAAM_F: "Mum", GESLACHT: "V", GEBOORTE: "G", INLEVEN: "J" },
    // 4: duplicate ID (first has real name) — later row is blank
    { ID: "4", NAAM: "Real Name", NAAM_F: "Real", GESLACHT: "M", GEBOORTE: "G", INLEVEN: "J" },
    { ID: "4", NAAM: "" },
    // 5: third parent (unmerged) + N.N. placeholder
    { ID: "5", NAAM: "N.N.", GESLACHT: "V", INLEVEN: "N" },
    // 6: OVERLIJDEN='B' — the stored "death" date is really the burial
    { ID: "6", NAAM: "Buried Only", NAAM_F: "Buried", GESLACHT: "M", PERIODETOT: packDate(1899, 3, 4), OVERLIJDEN: "B" },
    // 7, 8, 9: partners for the relationship-type rows below
    { ID: "7", NAAM: "Lat One", GESLACHT: "V" },
    { ID: "8", NAAM: "Church Groom", GESLACHT: "M" },
    { ID: "9", NAAM: "Church Bride", GESLACHT: "V" },
  ];

  const relations = [
    // 1: Kid -> Dad (parent-child)
    { ID: "1", PERSOON1: "1", PERSOON2: "2", RELATIE: "3" },
    // 2: Kid -> Mum
    { ID: "2", PERSOON1: "1", PERSOON2: "3", RELATIE: "3" },
    // 3: duplicate of row 2 — must be deduped
    { ID: "3", PERSOON1: "1", PERSOON2: "3", RELATIE: "3" },
    // 4: Kid -> placeholder (5) — makes Kid have 3 parents
    { ID: "4", PERSOON1: "1", PERSOON2: "5", RELATIE: "3" },
    // 5: Dad ↔ Mum marriage with explicit RELATIE=1, ended in 1975
    {
      ID: "5", PERSOON1: "2", PERSOON2: "3", RELATIE: "1", HUWELIJK: "H",
      HUWELIJKSPLAATS: "Brielle", PERIODE: packDate(1948, 6, 1),
      PERIODETOT: packDate(1975, 3, 12),
    },
    // 6: RELATIE=12 + HUWELIJK=R — a LAT relationship, still going.
    // The old rule read both markers as "divorced".
    { ID: "6", PERSOON1: "6", PERSOON2: "7", RELATIE: "12", HUWELIJK: "R" },
    // 7: church-only marriage
    { ID: "7", PERSOON1: "8", PERSOON2: "9", RELATIE: "1", HUWELIJK: "K" },
  ];

  const vermeldingen = [
    // Church wedding (soort 27) — used to be filed as marriage_banns
    { ID: "10", SOORT: "27", RELATIE: "7", DATUM: packDate(1901, 5, 6), PLAATS: "Brielle", SPECIFICATIE_1: "Ned. Hervormd" },
    // Marriage witness (soort 31) — used to land in `other`, and the
    // witness's name (VERMELDING.NAAM) was dropped entirely
    { ID: "11", SOORT: "31", RELATIE: "7", NAAM: "Arie van Beek uit Oudewater" },
    // Stillborn (soort 11) — used to be dropped
    { ID: "12", SOORT: "11", PERSOON: "5", DATUM: packDate(1880) },
    // Manner of death (soort 16 = verdronken) — used to be dropped
    { ID: "13", SOORT: "16", PERSOON: "6", DATUM: packDate(1899, 3, 1), PLAATS: "Maas" },
    // Relation end (soort 30) — not a timeline row; it is the relation's
    // end date
    { ID: "14", SOORT: "30", RELATIE: "5", DATUM: packDate(1975, 3, 12) },
    // Burial with an INFO memo pointer
    { ID: "15", SOORT: "4", PERSOON: "6", DATUM: packDate(1899, 3, 4), PLAATS: "Brielle", INFO: MEMO_POINTER },
    // A soort with no mapping of its own (9 = vondst) — stays `other`
    // but must become labelable
    { ID: "16", SOORT: "9", PERSOON: "1", PLAATS: "Rotterdam" },
    // Divorce (soort 29) with a court in SPECIFICATIE_1
    { ID: "17", SOORT: "29", RELATIE: "5", DATUM: packDate(1975, 3, 12), PLAATS: "Rotterdam", SPECIFICATIE_1: "Arrondissementsrechtbank Rotterdam" },
    // A baptism, and the witness that hangs off it via HOORTBIJ rather
    // than naming a person of its own
    { ID: "18", SOORT: "2", PERSOON: "1", DATUM: packDate(2009, 7, 5), PLAATS: "Brielle" },
    { ID: "19", SOORT: "6", NAAM: "Neeltje Buis", HOORTBIJ: "18" },
  ];

  const soorten = [
    { ID: "2", SOORT: "doop" },
    { ID: "4", SOORT: "begraven" },
    { ID: "6", SOORT: "doopgetuige" },
    { ID: "9", SOORT: "vondst" },
    { ID: "11", SOORT: "doodgeboren" },
    { ID: "16", SOORT: "verdronken" },
    { ID: "27", SOORT: "huwelijk kerk" },
    { ID: "29", SOORT: "scheiding" },
    { ID: "30", SOORT: "relatie einde" },
    { ID: "31", SOORT: "huwelijksgetuige" },
  ];

  const soortRelaties = [
    { ID: "1", RELATIE: "is gehuwd met" },
    { ID: "12", RELATIE: "heeft een LAT-relatie met" },
  ];

  // Two rows sharing a name — the master list is name-keyed, so they
  // must collapse to one Place.
  const plaatsen = [
    { PLAATS: "Brielle" },
    { PLAATS: "Rotterdam", JURISDICTIE: "Zuid-Holland" },
    { PLAATS: "Brielle" },
  ];

  const body =
    [
      ...table("PERSOON", PERSOON_COLUMNS, persons),
      ...table("RELATIE", RELATIE_COLUMNS, relations),
      ...table("PLAATSEN", PLAATSEN_COLUMNS, plaatsen),
      ...table("SOORT", SOORT_COLUMNS, soorten),
      ...table("SOORTRELATIE", SOORTRELATIE_COLUMNS, soortRelaties),
      ...table("VERMELDING", VERMELDING_COLUMNS, vermeldingen),
    ].join("\r\n") + "\r\n";

  // The 16-byte prefix carries the two section lengths that
  // extractMemoSection needs: bytes 4-8 = CSV length, 8-12 = memo length.
  const text = Buffer.from(body, "latin1");
  const memo = Buffer.from(MEMO_TEXT, "latin1");
  const header = Buffer.alloc(16);
  header.writeUInt32LE(text.length, 4);
  header.writeUInt32LE(memo.length, 8);
  return Buffer.concat([header, text, memo]);
}

test("fixture: basic parse shape", () => {
  const r = parseHzbBuffer(buildFixture());
  assert.equal(r.persons.length, 9, "dedup keeps one of the duplicate-ID pair");
  const p4 = r.persons.find((p) => p.id === 4);
  assert.equal(p4?.name, "Real Name", "keeps the non-blank duplicate");
});

test("fixture: relation dedupe + parent count", () => {
  const r = parseHzbBuffer(buildFixture());
  // 7 rows in → 6 unique (row 3 is a dup of row 2)
  assert.equal(r.report.duplicateRelationRows, 1);
  assert.equal(r.relations.length, 6);
  const jortLike = r.report.personsWithManyParents.find((x) => x.id === 1);
  assert.ok(jortLike, "kid with 3 parents should be flagged");
  assert.equal(jortLike!.parentCount, 3);
});

test("fixture: placeholder + marriage type inference", () => {
  const r = parseHzbBuffer(buildFixture());
  assert.equal(r.report.placeholders, 1);
  const married = r.relations.find((x) => x.person1 === 2 && x.person2 === 3);
  assert.ok(married);
  assert.equal(married!.type, 1, "explicit RELATIE=1 → married");
});

test("fixture: RELATIE.PERIODETOT is parsed", () => {
  const r = parseHzbBuffer(buildFixture());
  const ended = r.relations.find((x) => x.id === 5)!;
  assert.equal(ended.periodEnd.decoded, "1975-03-12");
  const live = r.relations.find((x) => x.id === 6)!;
  assert.equal(live.periodEnd.decoded, null, "a live relation has no end date");
});

test("relationship types: RELATIE=12 and HUWELIJK=R are not endings", () => {
  // The regression this locks in: both used to be read as "divorced".
  assert.equal(partnerRelationshipTypeFor("12", "R"), "lat");
  assert.equal(partnerRelationshipTypeFor("9", "R"), "living_together");
  assert.equal(partnerRelationshipTypeFor("2", "R"), "partnership");
  // HUWELIJK=R on its own only says "not a marriage".
  assert.equal(partnerRelationshipTypeFor("", "R"), "partnership");
});

test("relationship types: ceremony column wins, then SOORTRELATIE", () => {
  assert.equal(partnerRelationshipTypeFor("1", "H"), "married");
  assert.equal(partnerRelationshipTypeFor("1", "K"), "church_married");
  assert.equal(partnerRelationshipTypeFor("1", "I"), "betrothed");
  // RELATIE=1 "is gehuwd met" with no ceremony column recorded.
  assert.equal(partnerRelationshipTypeFor("1", ""), "married");
  assert.equal(partnerRelationshipTypeFor("11", ""), "extramarital");
  assert.equal(partnerRelationshipTypeFor("2", ""), "partnership");
  assert.equal(partnerRelationshipTypeFor("10", ""), "partnership");
  // Parent-child and anything unmapped record nothing.
  assert.equal(partnerRelationshipTypeFor("3", ""), null);
  assert.equal(partnerRelationshipTypeFor("", ""), null);
});

test("fixture: new event kinds are mapped, soort 30 is not an event", () => {
  const r = parseHzbBuffer(buildFixture());
  const byKind = new Map(r.events.map((e) => [e.kind, e]));

  assert.equal(byKind.get("church_wedding")?.id, 10, "soort 27 is a church wedding, not banns");
  assert.equal(byKind.get("marriage_witness")?.id, 11);
  assert.equal(byKind.get("stillborn")?.id, 12);
  assert.equal(byKind.get("death_circumstance")?.id, 13);
  assert.equal(byKind.get("divorce")?.id, 17);
  assert.ok(!r.events.some((e) => e.id === 14), "soort 30 is not a timeline row");

  assert.deepEqual(
    r.relationEnds.map((e) => [e.relationId, e.date.decoded]),
    [[5, "1975-03-12"]]
  );
});

test("fixture: unlabeled rows get the SOORT name, witnesses get the name", () => {
  const r = parseHzbBuffer(buildFixture());
  const manner = r.events.find((e) => e.id === 13)!;
  assert.equal(manner.specification, "verdronken", "the manner of death is preserved");

  const witness = r.events.find((e) => e.id === 11)!;
  assert.equal(witness.specification, "Arie van Beek uit Oudewater");

  const vondst = r.events.find((e) => e.id === 16)!;
  assert.equal(vondst.kind, "other");
  assert.equal(vondst.specification, "vondst", "an `other` row is still labelable");

  // A row that already had a qualifier keeps it untouched.
  const churchWedding = r.events.find((e) => e.id === 10)!;
  assert.equal(churchWedding.specification, "Ned. Hervormd");
  const divorce = r.events.find((e) => e.id === 17)!;
  assert.equal(divorce.specification, "Arrondissementsrechtbank Rotterdam");
});

test("fixture: HOORTBIJ rows inherit their parent event's person", () => {
  const r = parseHzbBuffer(buildFixture());
  const witness = r.events.find((e) => e.id === 19);
  assert.ok(witness, "a doopgetuige row must not be dropped as an orphan");
  assert.equal(witness!.kind, "witness_baptism");
  assert.equal(witness!.personId, 1, "inherited from the baptism it hangs off");
  assert.equal(witness!.specification, "Neeltje Buis");
});

test("fixture: VERMELDING.INFO memo pointers are resolved", () => {
  const r = parseHzbBuffer(buildFixture());
  const burial = r.events.find((e) => e.id === 15)!;
  assert.equal(burial.kind, "burial");
  assert.equal(burial.info, MEMO_TEXT, "stored the memo text, not the '0:45' pointer");
});

test("fixture: places are keyed by name, not by a fabricated id", () => {
  const r = parseHzbBuffer(buildFixture());
  // PLAATSEN has no ID column. Reading one produced id 0 for every row,
  // which made the importer's dedupe-by-source-id keep exactly one.
  assert.deepEqual(
    r.places.map((p) => p.name).sort(),
    ["Brielle", "Rotterdam"],
    "duplicate names collapse; all distinct names survive"
  );
});

test("fixture: OVERLIJDEN='B' provenance is retained", () => {
  const r = parseHzbBuffer(buildFixture());
  const buried = r.persons.find((p) => p.id === 6)!;
  assert.equal(buried.deathDateIsBurial, true);
  assert.equal(buried.death.decoded, "1899-03-04", "the date is left exactly as imported");
  assert.equal(r.persons.filter((p) => p.deathDateIsBurial).length, 1);
});

test("fixture: SOORTRELATIE labels are exposed for the enrichment report", () => {
  const r = parseHzbBuffer(buildFixture());
  assert.equal(r.relationTypeLabels["12"], "heeft een LAT-relatie met");
  assert.equal(r.relationTypeLabels["1"], "is gehuwd met");
});
