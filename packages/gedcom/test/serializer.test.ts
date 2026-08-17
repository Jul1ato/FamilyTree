import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeGedcom } from "../src/serializer.js";
import { buildDomain } from "../src/domain.js";
import { tokenize } from "../src/tokenizer.js";
import type { GedcomDomain } from "../src/types.js";

const parse = (body: string): GedcomDomain =>
  buildDomain(Buffer.from(`0 HEAD\n1 CHAR UTF-8\n1 GEDC\n2 VERS 5.5.1\n${body}0 TRLR\n`));

const out = (d: GedcomDomain) => serializeGedcom(d).text;
const lines = (text: string) => text.split("\r\n").filter(Boolean);

const INDI = (xref: string, name: string, extra = "") =>
  `0 ${xref} INDI\n1 NAME ${name}\n${extra}`;
const COUPLE = `${INDI("@I1@", "Jan /Rozen/", "1 SEX M\n")}${INDI("@I2@", "Anna /Smit/", "1 SEX F\n")}`;

// ─── shape ────────────────────────────────────────────────────────────

test("emits a valid 5.5.1 header, a submitter and a trailer", () => {
  const text = out(parse(INDI("@I1@", "A /B/")));
  const l = lines(text);
  assert.equal(l[0], "0 HEAD");
  assert.ok(l.includes("1 SOUR FAMILYTREE_APP"));
  assert.ok(l.includes("2 VERS 5.5.1"));
  assert.ok(l.includes("2 FORM LINEAGE-LINKED"));
  assert.ok(l.includes("1 CHAR UTF-8"));
  assert.ok(l.includes("1 SUBM @U1@"));
  assert.ok(l.includes("0 @U1@ SUBM"));
  assert.equal(l[l.length - 1], "0 TRLR");
});

test("uses CRLF, as the spec requires", () => {
  assert.ok(out(parse(INDI("@I1@", "A /B/"))).includes("\r\n"));
});

test("xrefs are renumbered from 1 in person order", () => {
  const text = out(parse(`${INDI("@I7@", "A /A/")}${INDI("@I3@", "B /B/")}`));
  assert.ok(text.includes("0 @I1@ INDI"));
  assert.ok(text.includes("0 @I2@ INDI"));
});

test("the same tree serializes byte-identically every time", () => {
  const d = parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n`);
  assert.equal(out(d), out(d));
  assert.equal(out(d), out(parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n`)));
});

test("the header date is only present when the caller supplies one", () => {
  const d = parse(INDI("@I1@", "A /B/"));
  assert.equal(serializeGedcom(d).text.includes("1 DATE "), false);
  assert.ok(serializeGedcom(d, { exportDate: "4 AUG 2026" }).text.includes("1 DATE 4 AUG 2026"));
});

// ─── persons ──────────────────────────────────────────────────────────

test("names go out in both the slashed form and the parts", () => {
  const text = out(parse(INDI("@I1@", "Jan Willem /Rozen/", "2 NICK Jantje\n")));
  assert.ok(text.includes("1 NAME Jan Willem /Rozen/"));
  assert.ok(text.includes("2 GIVN Jan Willem"));
  assert.ok(text.includes("2 SURN Rozen"));
  assert.ok(text.includes("2 NICK Jantje"));
});

test("gender maps back to GEDCOM's vocabulary", () => {
  assert.ok(out(parse(INDI("@I1@", "A /B/", "1 SEX F\n"))).includes("1 SEX F"));
  assert.ok(out(parse(INDI("@I1@", "A /B/", "1 SEX M\n"))).includes("1 SEX M"));
  assert.ok(out(parse(INDI("@I1@", "A /B/"))).includes("1 SEX U"));
});

test("a deceased person with no death detail exports as `DEAT Y`", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 DEAT Y\n")));
  assert.ok(text.includes("1 DEAT Y"));
});

test("a living person gets no DEAT at all", () => {
  assert.equal(out(parse(INDI("@I1@", "A /B/"))).includes("DEAT"), false);
});

test("an alias event goes back out as a second NAME, delimiters intact", () => {
  const text = out(parse(INDI("@I1@", "Anna /Smit/", "1 NAME Anna /de Vries/\n")));
  const indi = tokenize(text).records.find((r) => r.tag === "INDI")!;
  const names = indi.children.filter((c) => c.tag === "NAME").map((c) => c.value);
  assert.deepEqual(names, ["Anna /Smit/", "Anna /de Vries/"]);
});

test("a tag with no column is re-emitted as itself, not as EVEN", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 EMIG\n2 DATE 1905\n")));
  assert.ok(text.includes("1 EMIG"));
  assert.equal(text.includes("2 TYPE EMIG"), false);
});

test("an event kind with no GEDCOM tag travels in EVEN.TYPE", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 EVEN\n2 TYPE stillborn\n")));
  assert.ok(text.includes("1 EVEN"));
  assert.ok(text.includes("2 TYPE stillborn"));
});

// ─── families and endings ─────────────────────────────────────────────

test("a marriage exports as MARR with its date and place", () => {
  const text = out(
    parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 12 MAY 1910\n2 PLAC Delft\n`)
  );
  assert.ok(text.includes("1 MARR"));
  assert.ok(text.includes("2 DATE 12 MAY 1910"));
  assert.ok(text.includes("2 PLAC Delft"));
  assert.ok(text.includes("1 FAMS @F1@"));
});

test("a church marriage keeps its Religious type", () => {
  const text = out(parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 TYPE Religious\n`));
  assert.ok(text.includes("2 TYPE Religious"));
});

test("DIV in produces exactly one DIV out, with the same date", () => {
  const text = out(
    parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n1 DIV\n2 DATE 3 MAR 1925\n`)
  );
  // Import writes BOTH the relation columns and a divorce event; emitting
  // from both would double it.
  assert.equal(text.match(/^1 DIV$/gm)?.length, 1);
  assert.ok(text.includes("2 DATE 3 MAR 1925"));
});

test("a relation ended with no ending event still exports a DIV", () => {
  // The in-app "mark as divorced" action writes only the relation columns.
  const d = parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n`);
  d.edges[0].isEnded = true;
  d.edges[0].end = { raw: "1925", decoded: "1925", qualifier: null };
  const text = out(d);
  assert.equal(text.match(/^1 DIV$/gm)?.length, 1);
  assert.ok(text.includes("2 DATE 1925"));
});

test("ending a non-marriage is not called a divorce", () => {
  const d = parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 EVEN\n2 TYPE partnership\n`);
  d.edges[0].isEnded = true;
  d.edges[0].end = { raw: "1990", decoded: "1990", qualifier: null };
  const text = out(d);
  assert.equal(text.includes("1 DIV"), false);
  assert.ok(text.includes("2 TYPE relation_end"));
});

test("ANUL survives the round trip as ANUL", () => {
  const text = out(parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n1 ANUL\n2 DATE 1911\n`));
  assert.equal(text.match(/^1 ANUL$/gm)?.length, 1);
  assert.equal(text.includes("1 DIV"), false);
});

test("both divorces of a remarried couple are emitted", () => {
  const text = out(
    parse(
      `${COUPLE}` +
        `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n1 DIV\n2 DATE 1920\n` +
        `0 @F2@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1930\n1 DIV\n2 DATE 1940\n`
    )
  );
  assert.equal(text.match(/^1 DIV$/gm)?.length, 2, "repeated DIV is legal 5.5.1 and lossless");
});

test("a typeless legacy lives_with edge exports as living_together, not the retired marker", () => {
  // Migration 0069 converts every DB lives_with row to a typed partner
  // row, so this only covers an un-migrated install's edge that somehow
  // has no relationshipType at all.
  const d = parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n`);
  d.edges[0].kind = "lives_with";
  const text = out(d);
  assert.ok(text.includes("2 TYPE living_together"));
  assert.equal(text.includes("TYPE lives_with"), false);
});

test("a typed lives_with edge does not get a second marker", () => {
  const d = parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n`);
  d.edges[0].kind = "lives_with";
  d.edges[0].relationshipType = "living_together";
  const text = out(d);
  assert.equal(text.match(/2 TYPE living_together/g)?.length, 1);
});

test("no export ever writes the retired lives_with marker", () => {
  const text = out(parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n`));
  assert.equal(text.includes("lives_with"), false);
});

test("an association exports as ASSO + RELA on the record that owns it", () => {
  const text = out(
    parse(`${INDI("@I1@", "A /A/", "1 ASSO @I2@\n2 RELA godfather\n")}${INDI("@I2@", "B /B/")}`)
  );
  assert.ok(text.includes("1 ASSO @I2@"));
  assert.ok(text.includes("2 RELA godfather"));
});

// ─── line splitting and escaping ──────────────────────────────────────

test("no emitted line exceeds 255 bytes", () => {
  const text = out(parse(INDI("@I1@", "A /B/", `1 NOTE ${"long ".repeat(400)}\n`)));
  for (const l of lines(text)) {
    assert.ok(Buffer.byteLength(l, "utf8") <= 255, `line over 255 bytes: ${l.slice(0, 60)}…`);
  }
});

test("CONC splitting is lossless — the rejoined value equals the original", () => {
  const value = "x".repeat(900);
  const text = out(parse(INDI("@I1@", "A /B/", `1 NOTE ${value}\n`)));
  const note = tokenize(text).records.find((r) => r.tag === "INDI")!.children.find((c) => c.tag === "NOTE")!;
  assert.equal(note.value, value);
});

test("CONC never splits a multi-byte character", () => {
  const value = "é".repeat(400);
  const text = out(parse(INDI("@I1@", "A /B/", `1 NOTE ${value}\n`)));
  assert.equal(text.includes("�"), false);
  const note = tokenize(text).records.find((r) => r.tag === "INDI")!.children.find((c) => c.tag === "NOTE")!;
  assert.equal(note.value, value);
});

test("newlines become CONT and survive re-parsing", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 NOTE first\n2 CONT second\n")));
  assert.ok(text.includes("2 CONT second"));
  const note = tokenize(text).records.find((r) => r.tag === "INDI")!.children.find((c) => c.tag === "NOTE")!;
  assert.equal(note.value, "first\nsecond");
});

test("a literal @ is escaped and comes back as one @", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 NOTE mail me at a@@b.example\n")));
  assert.ok(text.includes("@@"));
  const note = tokenize(text).records.find((r) => r.tag === "INDI")!.children.find((c) => c.tag === "NOTE")!;
  assert.equal(note.value, "mail me at a@b.example");
});

// ─── archived fragments ───────────────────────────────────────────────

test("archived vendor tags are re-attached to their record", () => {
  const text = out(parse(INDI("@I1@", "A /B/", "1 _UID 12345\n")));
  assert.ok(text.includes("1 _UID 12345"), "an unmapped tag must come back out");
});

test("counts describe what was actually written", () => {
  const r = serializeGedcom(
    parse(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n1 MARB\n2 DATE 1909\n`)
  );
  assert.equal(r.counts.persons, 2);
  assert.equal(r.counts.families, 1);
  assert.equal(r.counts.events, 1);
});
