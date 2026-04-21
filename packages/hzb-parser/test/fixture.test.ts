import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHzbBuffer } from "../src/index.js";

// Hand-built tiny .hzb: 16-byte binary prefix + two tables (PERSOON, RELATIE)
// with quirks we care about:
//   - duplicate person ID (one has blank name → must be dropped)
//   - duplicate relation row (must be deduped)
//   - N.N. placeholder person (must be flagged)
//   - person with 3 parents (must be flagged, not dropped)

function buildFixture(): Buffer {
  const header = Buffer.alloc(16);
  const body = [
    `PERSOON,0000000005,"01-01-2026 00:00:00",ID,NAAM,NAAM_F,NAAM_F_SND,NAAM_M,NAAM_M_SND,NAAM_L,NAAM_L_SND,NAAM_T,NAAM_FMT,ROEPNAAM,GESLACHT,NOTITIES,XMEMO,PERIODE,PERIODE_2,PERIODETOT,PERIODETOT_2,EIGENCODE,KLEUR,BEGINDATUM,WEDUWEDATUM,KINDERENDATUM,ERFGENAMENDATUM,EINDDATUM,PERS_NUMMER,SOORT_PERS_NUMMER,IDSTAT,CHANGED,USERID,Z_REC_FLAG,GEBOORTEPLAATS,OVERLIJDENSPLAATS,GEBOORTE,OVERLIJDEN,INLEVEN,PRIVACY_MELDING,PRIVACY_VERIFICATIE,PRIVACY_TOESTEMMING,HUIDIG_ADRES,FAVORIET,IS_MERGED,HTML_DATUM,TELEFOON1,TELEFOON2,EMAIL,HUIDIG_ADRES_DATUM,SORTEERSLEUTEL`,
    // 1: child with 3 parents
    `1,"Kid Test",Kid,,,,Test,,,,,M,,,,,,,,,,,,,,,,,,,,,,,G,,J,,,,,,,,,,,,`,
    // 2, 3: two parents
    `2,"Dad",Dad,,,,,,,,,M,,,,,,,,,,,,,,,,,,,,,,,G,,J,,,,,,,,,,,,`,
    `3,"Mum",Mum,,,,,,,,,V,,,,,,,,,,,,,,,,,,,,,,,G,,J,,,,,,,,,,,,`,
    // 4: duplicate ID (first has real name) — later row is blank
    `4,"Real Name",Real,,,,,,,,,M,,,,,,,,,,,,,,,,,,,,,,,G,,J,,,,,,,,,,,,`,
    `4,"",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,`,
    // 5: third parent (unmerged) + N.N. placeholder
    `5,"N.N.",,,,,,,,,,V,,,,,,,,,,,,,,,,,,,,,,,,,,N,,,,,,,,,,,,`,
    `RELATIE,0000000005,"01-01-2026 00:00:00",ID,PERSOON1,PERSOON1_WS,PERSOON1_SEQ,PERSOON2,PERSOON2_WS,PERSOON2_SEQ,RELATIE,XMEMO,EIGENCODE,KINDERTAL,IDSTAT,CHANGED,USERID,Z_REC_FLAG,FAVORIET,PERIODE,PERIODE_2,PERIODETOT,PERIODETOT_2,HUWELIJKSPLAATS,HUWELIJK,IS_MERGED,NOTITIES`,
    // 1: Kid -> Dad (parent-child) type 3
    `1,1,Z,0,2,Z,0,3,,,,,,,,,,,,,,,`,
    // 2: Kid -> Mum type 3
    `2,1,Z,0,3,Z,0,3,,,,,,,,,,,,,,,`,
    // 3: duplicate of row 2 — must be deduped
    `3,1,Z,0,3,Z,0,3,,,,,,,,,,,,,,,`,
    // 4: Kid -> placeholder (5) type 3 — makes Kid have 3 parents
    `4,1,Z,0,5,Z,0,3,,,,,,,,,,,,,,,`,
    // 5: Dad ↔ Mum marriage with explicit RELATIE=1
    `5,2,Z,0,3,Z,0,1,,,,,,,,,,,,,,,,`,
  ].join("\r\n") + "\r\n";
  return Buffer.concat([header, Buffer.from(body, "latin1")]);
}

test("fixture: basic parse shape", () => {
  const r = parseHzbBuffer(buildFixture());
  assert.equal(r.persons.length, 5, "dedup keeps one of the duplicate-ID pair");
  const p4 = r.persons.find((p) => p.id === 4);
  assert.equal(p4?.name, "Real Name", "keeps the non-blank duplicate");
});

test("fixture: relation dedupe + parent count", () => {
  const r = parseHzbBuffer(buildFixture());
  // 5 rows in → 4 unique (row 3 is a dup of row 2)
  assert.equal(r.report.duplicateRelationRows, 1);
  assert.equal(r.relations.length, 4);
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
