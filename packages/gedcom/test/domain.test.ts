import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDomain } from "../src/domain.js";
import { edgeKey } from "../src/types.js";

const ged = (body: string) =>
  buildDomain(Buffer.from(`0 HEAD\n1 CHAR UTF-8\n1 GEDC\n2 VERS 5.5.1\n${body}0 TRLR\n`));

const INDI = (xref: string, name: string, extra = "") =>
  `0 ${xref} INDI\n1 NAME ${name}\n${extra}`;

// ─── names ────────────────────────────────────────────────────────────

test("splits the slashed NAME form", () => {
  const d = ged(INDI("@I1@", "Jan Willem /Rozen/"));
  const p = d.persons[0];
  assert.equal(p.firstName, "Jan");
  assert.equal(p.middleName, "Willem");
  assert.equal(p.surname, "Rozen");
  assert.equal(p.name, "Jan Willem Rozen");
});

test("GIVN/SURN/NICK substructures win over the slashed form", () => {
  const d = ged(INDI("@I1@", "ignored /alsoignored/", "2 GIVN Pieter\n2 SURN Bakker\n2 NICK Piet\n"));
  const p = d.persons[0];
  assert.equal(p.firstName, "Pieter");
  assert.equal(p.surname, "Bakker");
  assert.equal(p.nickname, "Piet");
});

test("SPFX is folded into the surname so a Dutch family sorts as one", () => {
  const a = ged(INDI("@I1@", "Jan /Rozen/", "2 SPFX van\n")).persons[0];
  const b = ged(INDI("@I1@", "Jan van /Rozen/")).persons[0];
  assert.equal(a.surname, "van Rozen");
  assert.equal(b.surname, "van Rozen");
});

test("a second NAME becomes an alias event rather than being dropped", () => {
  const d = ged(INDI("@I1@", "Anna /Smit/", "1 NAME Anna /de Vries/\n"));
  assert.equal(d.persons[0].surname, "Smit");
  const alias = d.events.find((e) => e.kind === "alias");
  assert.ok(alias, "expected an alias event");
  assert.equal(alias!.info, "Anna /de Vries/", "the surname delimiter must survive");
  assert.ok(d.warnings.some((w) => w.code === "second_name_aliased"));
});

test("name parts are clipped to the column limits", () => {
  const long = "x".repeat(400);
  const p = ged(INDI("@I1@", `${long} /${long}/`)).persons[0];
  assert.ok(p.name.length <= 200);
  assert.ok(p.firstName.length <= 100);
  assert.ok(p.surname.length <= 100);
});

// ─── sex, vitals ──────────────────────────────────────────────────────

test("SEX maps to the database gender vocabulary", () => {
  assert.equal(ged(INDI("@I1@", "A /B/", "1 SEX M\n")).persons[0].gender, "M");
  assert.equal(ged(INDI("@I1@", "A /B/", "1 SEX F\n")).persons[0].gender, "V");
  assert.equal(ged(INDI("@I1@", "A /B/", "1 SEX U\n")).persons[0].gender, "X");
  assert.equal(ged(INDI("@I1@", "A /B/")).persons[0].gender, "X");
});

test("BIRT and DEAT populate the first-class columns", () => {
  const p = ged(
    INDI("@I1@", "A /B/", "1 BIRT\n2 DATE 12 JAN 1890\n2 PLAC Amsterdam\n1 DEAT\n2 DATE 1950\n")
  ).persons[0];
  assert.equal(p.birth?.raw, "12 JAN 1890");
  assert.equal(p.birth?.decoded, "1890-01-12");
  assert.equal(p.birthPlace, "Amsterdam");
  assert.equal(p.death?.decoded, "1950");
  assert.equal(p.alive, false);
});

test("`DEAT Y` with no date still marks the person deceased", () => {
  const p = ged(INDI("@I1@", "A /B/", "1 DEAT Y\n")).persons[0];
  assert.equal(p.alive, false);
  assert.equal(p.death, null);
});

test("no DEAT leaves alive null — never true by default", () => {
  assert.equal(ged(INDI("@I1@", "A /B/")).persons[0].alive, null);
});

test("a second BIRT is kept as an event instead of overwriting the first", () => {
  const d = ged(
    INDI("@I1@", "A /B/", "1 BIRT\n2 DATE 1890\n1 BIRT\n2 DATE 1891\n")
  );
  assert.equal(d.persons[0].birth?.decoded, "1890");
  assert.ok(d.warnings.some((w) => w.code === "duplicate_vital_event"));
  assert.equal(d.events.filter((e) => e.specification === "BIRT").length, 1);
});

// ─── events ───────────────────────────────────────────────────────────

test("native event tags map to event kinds and keep the original tag", () => {
  const d = ged(
    INDI("@I1@", "A /B/", "1 BAPM\n2 DATE 1890\n1 CHR\n2 DATE 1891\n1 OCCU Bakker\n1 RESI Delft\n")
  );
  const kinds = d.events.map((e) => `${e.kind}:${e.specification}`);
  assert.deepEqual(kinds, ["baptism:BAPM", "baptism:CHR", "profession:OCCU", "residence:RESI"]);
  assert.equal(d.events.find((e) => e.kind === "profession")!.profession, "Bakker");
  assert.equal(d.events.find((e) => e.kind === "residence")!.residence, "Delft");
});

test("tags with no column become `other` with the tag in specification", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 EMIG\n2 DATE 1905\n2 PLAC Rotterdam\n"));
  const e = d.events[0];
  assert.equal(e.kind, "other");
  assert.equal(e.specification, "EMIG");
  assert.equal(e.place, "Rotterdam");
});

test("EVEN + TYPE maps straight back to one of our enum values", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 EVEN\n2 TYPE stillborn\n"));
  assert.equal(d.events[0].kind, "stillborn");
});

test("EVEN with a free-text TYPE stays `other` and keeps the text", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 EVEN\n2 TYPE military service\n"));
  assert.equal(d.events[0].kind, "other");
  assert.equal(d.events[0].specification, "military service");
});

test("ADOP is imported and flagged", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 ADOP\n2 DATE 1900\n"));
  assert.equal(d.events[0].specification, "ADOP");
  assert.ok(d.warnings.some((w) => w.code === "adoption_archived"));
});

test("AGE is captured when it is a plain number of years", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 BURI\n2 AGE 72y\n"));
  assert.equal(d.events[0].ageAtEvent, 72);
});

// ─── notes and sources ────────────────────────────────────────────────

test("an inline NOTE lands on the person", () => {
  assert.equal(ged(INDI("@I1@", "A /B/", "1 NOTE hello\n")).persons[0].notes, "hello");
});

test("a NOTE pointer is dereferenced", () => {
  const d = ged(`${INDI("@I1@", "A /B/", "1 NOTE @N1@\n")}0 @N1@ NOTE shared text\n`);
  assert.equal(d.persons[0].notes, "shared text");
});

test("a dangling NOTE pointer warns and leaves the note empty", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 NOTE @N9@\n"));
  assert.equal(d.persons[0].notes, "");
  assert.ok(d.warnings.some((w) => w.code === "xref_dangling"));
});

test("an over-long note is truncated with a marker and a warning", () => {
  const d = ged(INDI("@I1@", "A /B/", `1 NOTE ${"z".repeat(20_000)}\n`));
  const notes = d.persons[0].notes;
  assert.ok(notes.length <= 10_000);
  assert.ok(notes.includes("[truncated — full text in import archive]"));
  assert.ok(d.warnings.some((w) => w.code === "notes_truncated"));
});

test("SOUR citations attach to the person and flatten PAGE/QUAY", () => {
  const d = ged(
    `${INDI("@I1@", "A /B/", "1 SOUR @S1@\n2 PAGE folio 12\n2 QUAY 3\n")}0 @S1@ SOUR\n1 TITL Doopboek\n`
  );
  assert.equal(d.sources.length, 1);
  assert.equal(d.sources[0].title, "Doopboek");
  assert.equal(d.persons[0].sourceRefs[0].xref, "@S1@");
  assert.ok(d.persons[0].sourceRefs[0].note.includes("folio 12"));
  assert.ok(d.persons[0].sourceRefs[0].note.includes("QUAY 3"));
});

test("SSN and IDNO are archived and warned about, never mapped", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 SSN 123-45-6789\n1 IDNO abc\n"));
  const w = d.warnings.filter((x) => x.code === "sensitive_tag_archived");
  assert.equal(w.length, 2);
  // The value must never reach the report — only the tag and the xref.
  assert.equal(JSON.stringify(w).includes("123-45-6789"), false);
  assert.ok(d.fragments.some((f) => f.raw.includes("123-45-6789")));
});

test("vendor tags are counted in the histogram and archived", () => {
  const d = ged(INDI("@I1@", "A /B/", "1 _UID xyz\n1 _CUST 1\n"));
  assert.equal(d.unknownTags._UID, 1);
  assert.equal(d.unknownTags._CUST, 1);
  assert.ok(d.fragments.some((f) => f.raw.includes("_UID xyz")));
});

// ─── families ─────────────────────────────────────────────────────────

const COUPLE = `${INDI("@I1@", "Jan /Rozen/", "1 SEX M\n")}${INDI("@I2@", "Anna /Smit/", "1 SEX F\n")}`;

test("HUSB + WIFE produce one canonical partner edge", () => {
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n`);
  const partners = d.edges.filter((e) => e.kind === "partner");
  assert.equal(partners.length, 1);
  assert.equal(partners[0].p1, "@I1@");
  assert.equal(partners[0].p2, "@I2@");
  assert.equal(partners[0].marriageFlag, true);
  assert.equal(partners[0].relationshipType, "married");
  assert.equal(partners[0].marriage?.decoded, "1910");
});

test("MARR TYPE Religious becomes a church marriage", () => {
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 TYPE Religious\n`);
  assert.equal(d.edges[0].relationshipType, "church_married");
  assert.equal(d.edges[0].relationshipTypeRaw, "Religious");
});

test("ENGA with no MARR is a betrothal", () => {
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 ENGA\n2 DATE 1909\n`);
  assert.equal(d.edges[0].relationshipType, "betrothed");
});

test("an old export's structural lives_with marker imports as a typed partner edge", () => {
  // Migration 0069 collapsed kind=lives_with into partner +
  // relationship_type='living_together'; a FAM from a pre-0069 export
  // still carries the old "EVEN TYPE lives_with" marker and must import
  // to the same shape a fresh export now produces.
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 EVEN\n2 TYPE lives_with\n`);
  const partners = d.edges.filter((e) => e.kind === "partner");
  assert.equal(partners.length, 1);
  assert.equal(partners[0].relationshipType, "living_together");
});

test("a real MARR on the same FAM is never downgraded by the lives_with marker", () => {
  const d = ged(
    `${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n1 EVEN\n2 TYPE lives_with\n`
  );
  assert.equal(d.edges[0].relationshipType, "married");
});

test("EVEN TYPE living_together restores both the type and the date/place it carried", () => {
  // The date/place for a relationship type with no native GEDCOM tag
  // travels inside its own EVEN block (writeFamilyFacts in the
  // serializer) — losing it here silently drops a cohabitation's start
  // date on every export/import cycle.
  const d = ged(
    `${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 EVEN\n2 TYPE living_together\n2 DATE 2010\n2 PLAC Delft\n`
  );
  const partners = d.edges.filter((e) => e.kind === "partner");
  assert.equal(partners[0].relationshipType, "living_together");
  assert.equal(partners[0].marriage?.decoded, "2010");
  assert.equal(partners[0].marriagePlace, "Delft");
});

test("CHIL makes one parent_child edge per parent, child first", () => {
  const d = ged(
    `${COUPLE}${INDI("@I3@", "Kees /Rozen/")}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n`
  );
  const pc = d.edges.filter((e) => e.kind === "parent_child");
  assert.equal(pc.length, 2);
  assert.ok(pc.every((e) => e.p1 === "@I3@"));
  assert.deepEqual(pc.map((e) => e.p2).sort(), ["@I1@", "@I2@"]);
});

test("a single-parent family still records the edge", () => {
  const d = ged(
    `${INDI("@I1@", "Anna /Smit/")}${INDI("@I2@", "Kees /Smit/")}0 @F1@ FAM\n1 WIFE @I1@\n1 CHIL @I2@\n`
  );
  assert.equal(d.edges.filter((e) => e.kind === "parent_child").length, 1);
  assert.equal(d.edges.filter((e) => e.kind === "partner").length, 0);
});

test("a child with three parents keeps all three and warns", () => {
  const d = ged(
    `${COUPLE}${INDI("@I3@", "Extra /Parent/")}${INDI("@I4@", "Kid /Rozen/")}` +
      `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I4@\n` +
      `0 @F2@ FAM\n1 HUSB @I3@\n1 CHIL @I4@\n`
  );
  assert.equal(d.edges.filter((e) => e.kind === "parent_child").length, 3);
  assert.ok(d.warnings.some((w) => w.code === "extra_parents"));
});

// ─── endings ──────────────────────────────────────────────────────────

test("DIV sets the relation columns AND emits a divorce event", () => {
  const d = ged(
    `${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n1 DIV\n2 DATE 1925\n2 PLAC Utrecht\n`
  );
  const edge = d.edges.find((e) => e.kind === "partner")!;
  assert.equal(edge.isEnded, true);
  assert.equal(edge.end?.decoded, "1925");
  assert.equal(edge.endPlace, "Utrecht");

  const div = d.events.filter((e) => e.kind === "divorce");
  assert.equal(div.length, 1, "the timeline needs the event, the badge needs the columns");
  assert.equal(div[0].edge, edgeKey("partner", "@I1@", "@I2@"));
  assert.equal(div[0].date?.decoded, "1925");
});

test("ANUL ends the relation as an `other` event", () => {
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n1 ANUL\n2 DATE 1911\n`);
  assert.equal(d.edges[0].isEnded, true);
  assert.equal(d.events.find((e) => e.specification === "ANUL")?.kind, "other");
});

test("DIVF and SEPA are events only — they never end a relation", () => {
  for (const tag of ["DIVF", "SEPA"]) {
    const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n1 ${tag}\n2 DATE 1920\n`);
    assert.equal(d.edges[0].isEnded, false, `${tag} must not end the relation`);
    assert.ok(d.events.some((e) => e.specification === tag));
    assert.ok(d.warnings.some((w) => w.code === "divorce_filing_not_ending"));
  }
});

test("MARB becomes a relation-attached marriage_banns event", () => {
  const d = ged(`${COUPLE}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARB\n2 DATE 1909\n`);
  const banns = d.events.find((e) => e.kind === "marriage_banns")!;
  assert.equal(banns.edge, edgeKey("partner", "@I1@", "@I2@"));
});

test("a remarriage collision keeps the second marriage as events", () => {
  const d = ged(
    `${COUPLE}` +
      `0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1910\n1 DIV\n2 DATE 1920\n` +
      `0 @F2@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1930\n1 DIV\n2 DATE 1940\n`
  );
  // The unique index allows only one partner row for the pair.
  assert.equal(d.edges.filter((e) => e.kind === "partner").length, 1);
  assert.ok(d.warnings.some((w) => w.code === "remarriage_collision"));
  // Both divorces survive as events.
  const divorceYears = d.events.filter((e) => e.kind === "divorce").map((e) => e.date?.decoded);
  assert.deepEqual(divorceYears.sort(), ["1920", "1940"]);
});

// ─── xrefs ────────────────────────────────────────────────────────────

test("forward references resolve — a FAM before its INDI records", () => {
  const d = buildDomain(
    Buffer.from(
      `0 HEAD\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n${COUPLE}0 TRLR\n`
    )
  );
  assert.equal(d.edges.filter((e) => e.kind === "partner").length, 1);
  assert.equal(
    d.warnings.some((w) => w.code === "xref_dangling"),
    false
  );
});

test("a dangling HUSB pointer warns and does not invent a person", () => {
  const d = ged(`${INDI("@I1@", "A /B/")}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I9@\n`);
  assert.equal(d.persons.length, 1);
  assert.ok(d.warnings.some((w) => w.code === "xref_dangling" && w.params?.xref === "@I9@"));
});

test("a duplicate xref keeps the first definition and warns", () => {
  const d = ged(`${INDI("@I1@", "First /One/")}${INDI("@I1@", "Second /Two/")}`);
  assert.equal(d.persons.length, 1);
  assert.equal(d.persons[0].surname, "One");
  assert.ok(d.warnings.some((w) => w.code === "xref_duplicate"));
});

test("a parent_child cycle is imported and reported with its chain", () => {
  const d = ged(
    `${INDI("@I1@", "A /A/")}${INDI("@I2@", "B /B/")}` +
      `0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n` +
      `0 @F2@ FAM\n1 HUSB @I2@\n1 CHIL @I1@\n`
  );
  assert.equal(d.edges.filter((e) => e.kind === "parent_child").length, 2);
  const cycle = d.warnings.find((w) => w.code === "parent_child_cycle");
  assert.ok(cycle, "a cyclic file must import and warn, not fail");
  assert.ok(String(cycle!.params?.chain).includes("@I1@"));
});

// ─── ASSO ─────────────────────────────────────────────────────────────

test("ASSO becomes a directional `other` edge", () => {
  const d = ged(`${COUPLE}${INDI("@I1@", "x /y/").slice(0, 0)}` +
    `0 @I3@ INDI\n1 NAME C /C/\n1 ASSO @I1@\n2 RELA godfather\n`);
  const other = d.edges.filter((e) => e.kind === "other");
  assert.equal(other.length, 1);
  assert.equal(other[0].p1, "@I3@");
  assert.equal(other[0].p2, "@I1@");
  assert.equal(other[0].relationshipTypeRaw, "godfather");
});

test("an ASSO recorded from both sides is deduped", () => {
  const d = ged(
    `${INDI("@I1@", "A /A/", "1 ASSO @I2@\n2 RELA witness\n")}` +
      `${INDI("@I2@", "B /B/", "1 ASSO @I1@\n2 RELA witness\n")}`
  );
  assert.equal(d.edges.filter((e) => e.kind === "other").length, 1);
  assert.ok(d.warnings.some((w) => w.code === "asso_duplicate"));
});

test("a dangling ASSO target warns rather than creating a broken edge", () => {
  const d = ged(INDI("@I1@", "A /A/", "1 ASSO @I9@\n"));
  assert.equal(d.edges.length, 0);
  assert.ok(d.warnings.some((w) => w.code === "xref_dangling" && w.params?.from === "ASSO"));
});

// ─── header ───────────────────────────────────────────────────────────

test("the header records both the declared and the detected charset", () => {
  const d = ged("");
  assert.equal(d.header.charsetDeclared, "UTF-8");
  // Pure-ASCII content, so the declaration is honoured rather than guessed at.
  assert.equal(d.header.charsetDetected, "utf-8");
  assert.equal(d.header.version, "5.5.1");
});

test("a non-5.5.1 version is accepted with a warning", () => {
  const d = buildDomain(Buffer.from("0 HEAD\n1 GEDC\n2 VERS 7.0\n0 TRLR\n"));
  assert.ok(d.warnings.some((w) => w.code === "version_not_551"));
});

test("source_id ordering follows file order", () => {
  const d = ged(`${INDI("@I5@", "A /A/")}${INDI("@I2@", "B /B/")}`);
  assert.deepEqual(
    d.persons.map((p) => [p.xref, p.order]),
    [
      ["@I5@", 1],
      ["@I2@", 2],
    ]
  );
});

test("an explicit GIVN is trusted — no particle is moved against the exporter", () => {
  const p = ged(INDI("@I1@", "ignored /Rozen/", "2 GIVN Jan van\n2 SURN Rozen\n")).persons[0];
  assert.equal(p.surname, "Rozen");
  assert.equal(p.middleName, "van");
});

test("a particle is lowercased when folded into the surname", () => {
  assert.equal(ged(INDI("@I1@", "Jan Van /Rozen/")).persons[0].surname, "van Rozen");
});

test("a multi-word particle is kept whole", () => {
  assert.equal(ged(INDI("@I1@", "Piet van der /Berg/")).persons[0].surname, "van der Berg");
});
