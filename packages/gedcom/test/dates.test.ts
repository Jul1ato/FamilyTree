import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGedcomDate, emitGedcomDate, isValidGedcomDateSyntax } from "../src/dates.js";
import type { GedcomWarning } from "../src/types.js";

const parse = (s: string) => {
  const warnings: GedcomWarning[] = [];
  return { d: parseGedcomDate(s, warnings), warnings };
};

test("raw is preserved byte-for-byte, always", () => {
  for (const s of ["12 JAN 1890", "ABT 1750", "gibberish", "BET 1712 AND 1715", ""]) {
    assert.equal(parse(s).d.raw, s);
  }
});

test("full, partial and bare dates decode", () => {
  assert.equal(parse("12 JAN 1890").d.decoded, "1890-01-12");
  assert.equal(parse("JAN 1890").d.decoded, "1890-01");
  assert.equal(parse("1890").d.decoded, "1890");
  assert.equal(parse("3 SEP 1712").d.decoded, "1712-09-03");
});

test("month names are case-insensitive and tolerate a trailing dot", () => {
  assert.equal(parse("12 jan 1890").d.decoded, "1890-01-12");
  assert.equal(parse("12 Jan. 1890").d.decoded, "1890-01-12");
});

test("approximation qualifiers are captured, not discarded", () => {
  for (const [prefix, q] of [
    ["ABT", "abt"],
    ["CAL", "cal"],
    ["EST", "est"],
    ["BEF", "bef"],
    ["AFT", "aft"],
  ] as const) {
    const { d } = parse(`${prefix} 1750`);
    assert.equal(d.qualifier, q);
    assert.equal(d.decoded, "1750");
  }
});

test("BET x AND y anchors on x and keeps y", () => {
  const { d } = parse("BET 1712 AND 1715");
  assert.equal(d.qualifier, "bet");
  assert.equal(d.decoded, "1712");
  assert.equal(d.decodedEnd, "1715");
});

test("FROM x TO y anchors on x and keeps y", () => {
  const { d } = parse("FROM 1 JAN 1900 TO 31 DEC 1910");
  assert.equal(d.qualifier, "from");
  assert.equal(d.decoded, "1900-01-01");
  assert.equal(d.decodedEnd, "1910-12-31");
});

test("a bare FROM with no TO still decodes", () => {
  const { d } = parse("FROM 1900");
  assert.equal(d.qualifier, "from");
  assert.equal(d.decoded, "1900");
  assert.equal(d.decodedEnd, null);
});

test("TO on its own is a period, not a range end", () => {
  assert.equal(parse("TO 1900").d.qualifier, "to");
});

test("INT keeps the interpreted date and drops only the phrase", () => {
  const { d } = parse("INT 1900 (about the time of the move)");
  assert.equal(d.qualifier, "int");
  assert.equal(d.decoded, "1900");
});

test("a bare phrase decodes to null and warns", () => {
  const { d, warnings } = parse("(sometime before the war)");
  assert.equal(d.decoded, null);
  assert.equal(d.qualifier, "phrase");
  assert.ok(warnings.some((w) => w.code === "date_phrase_only"));
});

test("dual years take the first year", () => {
  assert.equal(parse("1749/50").d.decoded, "1749");
  assert.equal(parse("12 FEB 1749/50").d.decoded, "1749-02-12");
});

test("a non-Gregorian calendar escape refuses to decode and says why", () => {
  const { d, warnings } = parse("@#DJULIAN@ 12 JAN 1700");
  assert.equal(d.decoded, null);
  const w = warnings.find((x) => x.code === "date_calendar_escape");
  assert.equal(w?.params?.calendar, "JULIAN");
});

test("an explicit Gregorian escape decodes normally", () => {
  assert.equal(parse("@#DGREGORIAN@ 12 JAN 1890").d.decoded, "1890-01-12");
});

test("free text decodes to null with a warning", () => {
  const { d, warnings } = parse("sometime in the spring");
  assert.equal(d.decoded, null);
  assert.ok(warnings.some((w) => w.code === "date_unparsed"));
});

test("an implausible year is refused rather than stored", () => {
  assert.equal(parse("12 JAN 9999").d.decoded, null);
  assert.equal(parse("0").d.decoded, null);
});

// ─── emission ─────────────────────────────────────────────────────────

test("a raw value that is already valid GEDCOM is emitted verbatim", () => {
  for (const s of ["12 JAN 1890", "ABT 1750", "BET 1712 AND 1715", "FROM 1900 TO 1910"]) {
    assert.equal(emitGedcomDate(s, null), s);
  }
});

test("ISO and DD-MM-YYYY become canonical GEDCOM forms", () => {
  assert.equal(emitGedcomDate("2009-06-26", "2009-06-26"), "26 JUN 2009");
  assert.equal(emitGedcomDate("1890-01", "1890-01"), "JAN 1890");
  assert.equal(emitGedcomDate("26-06-2009", null), "26 JUN 2009");
  assert.equal(emitGedcomDate(null, "1890-03-04"), "4 MAR 1890");
});

test("a Haza packed integer decodes, and its approximate flag becomes ABT", () => {
  // year 2009, month 6, day 26, exact flag.
  const exact = (2009 << 14) | (6 << 10) | (26 << 5) | 2;
  assert.equal(emitGedcomDate(String(exact), null), "26 JUN 2009");

  // Same date with the approximate bit set — the one qualifier the SQL
  // decoder throws away.
  const approx = (2009 << 14) | (6 << 10) | (26 << 5) | 16;
  assert.equal(emitGedcomDate(String(approx), null), "ABT 26 JUN 2009");

  // Year-only approximate, the 15th-century ancestor case.
  const yearOnly = (1450 << 14) | 18;
  assert.equal(emitGedcomDate(String(yearOnly), null), "ABT 1450");
});

test("a bare four-digit year is a year, never a packed integer", () => {
  assert.equal(emitGedcomDate("1890", null), "1890");
});

test("undecodable junk becomes a legal date phrase, never a guess", () => {
  assert.equal(emitGedcomDate("circa the great fire", null), "(circa the great fire)");
  // Parens in the source cannot be allowed to close the phrase early.
  assert.equal(emitGedcomDate("weird (thing)", null), "(weird thing)");
});

test("no date at all emits nothing", () => {
  assert.equal(emitGedcomDate(null, null), null);
  assert.equal(emitGedcomDate("", null), null);
});

test("the syntax check accepts every legal shape and rejects our internal ones", () => {
  for (const ok of [
    "1890",
    "JAN 1890",
    "12 JAN 1890",
    "ABT 1750",
    "BET 1712 AND 1715",
    "FROM 1900 TO 1910",
    "INT 1900 (phrase)",
    "(free text)",
    "1749/50",
    "@#DJULIAN@ 1700",
  ]) {
    assert.equal(isValidGedcomDateSyntax(ok), true, ok);
  }
  for (const bad of ["2009-06-26", "26-06-2009", "32922434", "not a date"]) {
    assert.equal(isValidGedcomDateSyntax(bad), false, bad);
  }
});

test("emission round-trips back through the parser", () => {
  for (const raw of ["12 JAN 1890", "ABT 1750", "BET 1712 AND 1715", "1749/50"]) {
    const emitted = emitGedcomDate(raw, null)!;
    const reparsed = parseGedcomDate(emitted);
    assert.equal(reparsed.raw, raw);
    assert.equal(reparsed.decoded, parseGedcomDate(raw).decoded);
  }
});
