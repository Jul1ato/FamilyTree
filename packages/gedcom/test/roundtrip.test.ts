// L2 — round-trip property tests.
//
// The contract from the design rules: `parse(serialize(x)) ≡ x` for every
// supported fact. Two sources of x: hand-written fixtures that pin the
// awkward cases, and ~100 pseudo-random trees so the cases nobody thought
// of get covered too.
//
// The PRNG is seeded and deterministic, so a failure is reproducible from
// the printed seed alone — a random-seed generator would report a bug once
// and never again.

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDomain } from "../src/domain.js";
import { serializeGedcom } from "../src/serializer.js";
import type { GedcomDomain } from "../src/types.js";

/** mulberry32 — small, fast, and reproducible from a 32-bit seed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The comparable shape of a domain — what round-tripping must preserve. */
function fingerprint(d: GedcomDomain) {
  const byXref = new Map(d.persons.map((p) => [p.xref, p]));
  // Xrefs are renumbered on export, so identity is content, not label.
  const nameOf = (x: string) => {
    const p = byXref.get(x);
    return p ? `${p.name}|${p.birth?.raw ?? ""}` : x;
  };

  return {
    persons: d.persons
      .map((p) =>
        [
          p.name,
          p.firstName,
          p.middleName,
          p.surname,
          p.nickname,
          p.gender,
          p.birth?.raw ?? "",
          p.birthPlace ?? "",
          p.death?.raw ?? "",
          p.deathPlace ?? "",
          String(p.alive),
          p.notes,
        ].join("~")
      )
      .sort(),
    edges: d.edges
      .map((e) =>
        [
          e.kind,
          nameOf(e.p1),
          nameOf(e.p2),
          e.relationshipType ?? "",
          String(e.marriageFlag),
          e.marriage?.raw ?? "",
          e.marriagePlace ?? "",
          String(e.isEnded),
          e.end?.raw ?? "",
          e.endPlace ?? "",
        ].join("~")
      )
      .sort(),
    events: d.events
      .map((e) =>
        [
          e.kind,
          e.personXref ? nameOf(e.personXref) : "",
          e.date?.raw ?? "",
          e.place ?? "",
          e.specification,
          e.info,
          e.profession,
          e.residence,
        ].join("~")
      )
      .sort(),
    sources: d.sources.map((s) => `${s.title}~${s.citation}`).sort(),
  };
}

function roundTrip(text: string): { before: GedcomDomain; after: GedcomDomain; out: string } {
  const before = buildDomain(Buffer.from(text));
  const out = serializeGedcom(before).text;
  const after = buildDomain(Buffer.from(out));
  return { before, after, out };
}

function assertRoundTrips(text: string, label: string): void {
  const { before, after, out } = roundTrip(text);
  try {
    assert.deepEqual(fingerprint(after), fingerprint(before));
  } catch (err) {
    console.error(`\n─── ${label} — serialized output ───\n${out}`);
    throw err;
  }
  // Serializing twice must be a fixed point: the second pass is what a
  // user gets when they re-export an imported tree.
  assert.equal(serializeGedcom(after).text, out, `${label}: export is not idempotent`);
}

// ─── fixtures ─────────────────────────────────────────────────────────

const FIXTURES: Array<[string, string]> = [
  [
    "a couple, a child, a marriage and a divorce",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Jan Willem /van Rozen/
1 SEX M
1 BIRT
2 DATE 12 JAN 1890
2 PLAC Amsterdam
1 DEAT
2 DATE ABT 1950
0 @I2@ INDI
1 NAME Anna /Smit/
1 SEX F
1 BIRT
2 DATE BET 1892 AND 1894
0 @I3@ INDI
1 NAME Kees /van Rozen/
1 SEX M
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE 3 MAY 1915
2 PLAC Delft
1 DIV
2 DATE 1930
0 TRLR
`,
  ],
  [
    "life events of every mapped kind",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Piet /Bakker/
1 SEX M
1 BAPM
2 DATE 4 APR 1880
2 PLAC Utrecht
1 BURI
2 DATE 1955
1 CREM
2 DATE 1955
1 OCCU Bakker
2 DATE FROM 1900 TO 1930
1 RESI Delft
1 NATI Nederlands
1 EMIG
2 DATE 1905
1 EVEN
2 TYPE stillborn
0 TRLR
`,
  ],
  [
    "notes, sources and an association",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME A /One/
1 NOTE a note that is long enough to need splitting ${"x".repeat(400)}
1 SOUR @S1@
2 PAGE folio 12
1 ASSO @I2@
2 RELA godfather
0 @I2@ INDI
1 NAME B /Two/
0 @S1@ SOUR
1 TITL Doopboek Delft
1 AUTH Kerk
0 TRLR
`,
  ],
  [
    "a single parent and an unpartnered pair of parents",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Solo /Parent/
1 SEX F
0 @I2@ INDI
1 NAME Kid /Parent/
0 @I3@ INDI
1 NAME Other /Parent/
1 SEX M
0 @I4@ INDI
1 NAME Second /Kid/
0 @F1@ FAM
1 WIFE @I1@
1 CHIL @I2@
0 @F2@ FAM
1 HUSB @I3@
1 WIFE @I1@
1 CHIL @I4@
0 TRLR
`,
  ],
  [
    "a same-sex couple",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME A /Alpha/
1 SEX M
0 @I2@ INDI
1 NAME B /Beta/
1 SEX M
0 @F1@ FAM
1 HUSB @I1@
1 HUSB @I2@
1 MARR
2 DATE 2015
0 TRLR
`,
  ],
  [
    "partial and awkward dates",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME D /Dates/
1 BIRT
2 DATE 1749/50
1 DEAT
2 DATE EST 1800
1 BAPM
2 DATE INT 1755 (from the parish register)
1 BURI
2 DATE (unknown, sometime after the fire)
0 TRLR
`,
  ],
  [
    // Migration 0069 collapsed kind=lives_with into a typed partner row;
    // this pins that the type AND its start date/place — which travel in
    // EVEN.TYPE rather than a native GEDCOM tag — both survive the round
    // trip (a bug in the importer once dropped the date silently).
    "a cohabiting couple with a start date and place",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Jeroen /van Beek/
1 SEX M
0 @I2@ INDI
1 NAME Meike /van Esch/
1 SEX F
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 EVEN
2 TYPE living_together
2 DATE 2010
2 PLAC Utrecht
0 TRLR
`,
  ],
  [
    "unicode names and an @ in a note",
    `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Kätherine /Müller-Lüdenscheidt/
1 NOTE reach me at kaethe@@example.test
0 @I2@ INDI
1 NAME 李 /王/
0 TRLR
`,
  ],
];

for (const [label, text] of FIXTURES) {
  test(`round-trips: ${label}`, () => assertRoundTrips(text, label));
}

// ─── random trees ─────────────────────────────────────────────────────

const FIRST = ["Jan", "Anna", "Piet", "Marie", "Kees", "Geertruida", "Willem", "Käthe", "李"];
const PARTICLES = ["", "", "", "van ", "de ", "van der "];
const LAST = ["Rozen", "Smit", "Bakker", "Müller", "de Vries", "Jansen", "王"];
const PLACES = ["Amsterdam", "Delft", "Utrecht", "Rotterdam", "'s-Hertogenbosch", ""];
const DATES = [
  "12 JAN 1890",
  "1890",
  "ABT 1750",
  "BET 1712 AND 1715",
  "FROM 1900 TO 1910",
  "EST 1800",
  "1749/50",
  "",
];
const EVENT_LINES = [
  "1 BAPM\n2 DATE 1880\n",
  "1 BURI\n2 PLAC Delft\n",
  "1 OCCU Bakker\n",
  "1 RESI Utrecht\n",
  "1 EMIG\n2 DATE 1905\n",
  "1 EVEN\n2 TYPE death_circumstance\n",
  "",
];

function randomTree(seed: number): string {
  const r = prng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const n = 12 + Math.floor(r() * 38);

  let out = "0 HEAD\n1 CHAR UTF-8\n1 GEDC\n2 VERS 5.5.1\n";
  for (let i = 1; i <= n; i++) {
    const gender = r() < 0.45 ? "M" : r() < 0.9 ? "F" : "U";
    out += `0 @I${i}@ INDI\n`;
    out += `1 NAME ${pick(FIRST)} ${pick(PARTICLES)}/${pick(LAST)}/\n`;
    out += `1 SEX ${gender}\n`;
    const birth = pick(DATES);
    if (birth) out += `1 BIRT\n2 DATE ${birth}\n${pick(PLACES) ? `2 PLAC ${pick(PLACES)}\n` : ""}`;
    if (r() < 0.6) {
      const death = pick(DATES);
      out += death ? `1 DEAT\n2 DATE ${death}\n` : "1 DEAT Y\n";
    }
    if (r() < 0.4) out += pick(EVENT_LINES);
    if (r() < 0.15) out += `1 NOTE ${"note ".repeat(1 + Math.floor(r() * 80))}\n`;
    if (r() < 0.1) out += `1 NAME ${pick(FIRST)} /${pick(LAST)}/\n`;
  }

  const famCount = Math.floor(n / 3);
  for (let f = 1; f <= famCount; f++) {
    const husb = 1 + Math.floor(r() * n);
    let wife = 1 + Math.floor(r() * n);
    if (wife === husb) wife = (wife % n) + 1;
    out += `0 @F${f}@ FAM\n1 HUSB @I${husb}@\n1 WIFE @I${wife}@\n`;
    if (r() < 0.7) {
      out += `1 MARR\n`;
      const d = pick(DATES);
      if (d) out += `2 DATE ${d}\n`;
      if (r() < 0.4) out += `2 PLAC ${pick(PLACES) || "Delft"}\n`;
    }
    if (r() < 0.2) {
      out += `1 DIV\n`;
      const d = pick(DATES);
      if (d) out += `2 DATE ${d}\n`;
    }
    const kids = Math.floor(r() * 4);
    const used = new Set([husb, wife]);
    for (let k = 0; k < kids; k++) {
      const kid = 1 + Math.floor(r() * n);
      if (used.has(kid)) continue;
      used.add(kid);
      out += `1 CHIL @I${kid}@\n`;
    }
  }
  return out + "0 TRLR\n";
}

test("round-trips 100 pseudo-random trees", () => {
  for (let seed = 1; seed <= 100; seed++) {
    assertRoundTrips(randomTree(seed), `random tree seed=${seed}`);
  }
});

test("a divorce survives repeated round trips without multiplying", () => {
  let text = FIXTURES[0][1];
  for (let i = 0; i < 4; i++) {
    const { out } = roundTrip(text);
    assert.equal(
      out.split("\r\n").filter((l) => l === "1 DIV").length,
      1,
      `pass ${i + 1}: a divorce must not breed`
    );
    text = out;
  }
});

test("random trees never lose a person or an edge", () => {
  for (let seed = 200; seed <= 240; seed++) {
    const { before, after } = roundTrip(randomTree(seed));
    assert.equal(after.persons.length, before.persons.length, `seed ${seed}: persons`);
    assert.equal(after.edges.length, before.edges.length, `seed ${seed}: edges`);
  }
});
