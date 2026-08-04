// L4(a) — independent oracle.
//
// We are not the only judge of our own output. `read-gedcom` is a
// third-party 5.5.1 parser with no shared code, no shared assumptions and
// no interest in our bugs; if it disagrees with us about what our export
// says, our export is wrong.
//
// The manual half of L4 (import into Gramps and webtrees, spot-check a
// known branch person by person) lives in
// docs/runbooks/gedcom-verification.md — a library can tell us the file
// parses, only a real genealogy program can tell us it reads correctly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readGedcom } from "read-gedcom";
import { buildDomain } from "../src/domain.js";
import { serializeGedcom } from "../src/serializer.js";

const TREE = `0 HEAD
1 CHAR UTF-8
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Jan Willem /van Rozen/
1 SEX M
1 BIRT
2 DATE 12 JAN 1890
2 PLAC Amsterdam
1 DEAT
2 DATE 4 MAR 1955
1 OCCU Bakker
0 @I2@ INDI
1 NAME Anna Maria /Smit/
1 SEX F
1 BIRT
2 DATE ABT 1892
0 @I3@ INDI
1 NAME Kees /van Rozen/
1 SEX M
1 BIRT
2 DATE 1920
0 @I4@ INDI
1 NAME Käthe /Müller/
1 SEX F
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE 3 MAY 1915
2 PLAC Delft
1 DIV
2 DATE 1930
0 @F2@ FAM
1 HUSB @I1@
1 WIFE @I4@
1 MARR
2 DATE 1935
0 TRLR
`;

function exportOf(source: string): string {
  return serializeGedcom(buildDomain(Buffer.from(source)), {
    submitterName: "Test Suite",
    fileName: "test.ged",
  }).text;
}

test("an independent parser reads our export without error", () => {
  const root = readGedcom(Buffer.from(exportOf(TREE)));
  assert.equal(root.getIndividualRecord().length, 4);
  assert.equal(root.getFamilyRecord().length, 2);
});

test("the independent parser sees the same names we wrote", () => {
  const root = readGedcom(Buffer.from(exportOf(TREE)));
  const names = root.getIndividualRecord().getName().value() as string[];
  assert.deepEqual(names.sort(), [
    "Anna Maria /Smit/",
    "Jan Willem /van Rozen/",
    "Kees /van Rozen/",
    "Käthe /Müller/",
  ]);
});

test("the independent parser resolves our family links", () => {
  const root = readGedcom(Buffer.from(exportOf(TREE)));
  const fams = root.getFamilyRecord();
  const husbands = fams.getHusband().value() as string[];
  const wives = fams.getWife().value() as string[];
  // Two families, both with the same husband (a remarriage).
  assert.equal(husbands.length, 2);
  assert.equal(new Set(husbands).size, 1);
  assert.equal(wives.length, 2);
});

test("the independent parser reads our dates as dates, not as text", () => {
  const root = readGedcom(Buffer.from(exportOf(TREE)));
  const birthDates = root.getIndividualRecord().getEventBirth().getDate().value();
  assert.ok(
    (birthDates as unknown[]).some((d) => String(d) === "12 JAN 1890"),
    `expected 12 JAN 1890 among ${JSON.stringify(birthDates)}`
  );
});

test("a re-exported export is still readable — the format does not drift", () => {
  const once = exportOf(TREE);
  const twice = exportOf(once);
  assert.equal(twice, once, "export must be a fixed point");
  assert.equal(readGedcom(Buffer.from(twice)).getIndividualRecord().length, 4);
});

test("unicode names survive to the independent parser intact", () => {
  const root = readGedcom(Buffer.from(exportOf(TREE)));
  const names = root.getIndividualRecord().getName().value() as string[];
  assert.ok(names.includes("Käthe /Müller/"));
});

test("a long note round-trips through the oracle's CONC handling", () => {
  const long = "x".repeat(900);
  const source = `0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME A /B/\n1 NOTE ${long}\n0 TRLR\n`;
  const root = readGedcom(Buffer.from(exportOf(source)));
  const note = root.getIndividualRecord().getNote().value() as string[];
  assert.equal(note[0], long, "CONC must rejoin with no separator");
});
