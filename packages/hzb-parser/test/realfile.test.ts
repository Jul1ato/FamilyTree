import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseHzbFile } from "../src/index.js";
import { toCanonical } from "../src/canonical.js";
import { partnerRelationshipTypeFor, type EventKind } from "../src/domain.js";

// The real backup contains living people's data and is deliberately NOT
// in the repo. Point HZB_SAMPLE_PATH at your private copy to run this
// suite (see docs/security/manual-checklist.md); it skips otherwise.
const REAL_FILE = process.env.HZB_SAMPLE_PATH
  ? resolve(process.env.HZB_SAMPLE_PATH)
  : resolve(
      new URL(".", import.meta.url).pathname,
      "../../../Demonstratie.MDB 20260410_2033-backup.hzb"
    );

// This suite is skipped when the real file isn't available (e.g. CI with
// only the fixture). When it IS available, it locks in the key invariants
// we care about: counts match, no orphans, known fingerprint cases caught.
const hasRealFile = existsSync(REAL_FILE);

test("real .hzb: counts match declared", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  assert.equal(r.report.declaredPersonCount, 13307);
  assert.equal(r.report.parsedPersonCount, 13307);
  assert.equal(r.report.declaredRelationCount, 22027);
  // One duplicate relation row is expected: [12187, 12186, 3] appears
  // twice in the source — same quirk the prior POC hit.
  assert.equal(r.report.duplicateRelationRows, 1);
  assert.equal(r.report.parsedRelationCount, 22026);
  assert.equal(r.report.orphanRelations.length, 0);
});

test("real .hzb: placeholder and >2-parents flags fire", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  assert.ok(r.report.placeholders > 0, "should flag N.N. persons");
  // Known case from the data: Jort Bouwman (id 12187) has 3 parents due to
  // an unmerged duplicate mother. If this assertion ever fails, someone
  // likely dedup'd it upstream — good, but update the test intentionally.
  const jort = r.report.personsWithManyParents.find((x) => x.id === 12187);
  assert.ok(jort, "person 12187 (Jort Bouwman) should have >2 parents");
  assert.equal(jort!.parentCount, 3);
});

test("real .hzb: XMEMO stories resolve into person/relation notes", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  // Known case: Hermanus Oliemans (id 1065) has a 1032-char story stored
  // via an XMEMO pointer into the trailing memo-blob section.
  const hermanus = r.persons.find((p) => p.id === 1065);
  assert.ok(hermanus);
  assert.match(hermanus!.name, /Hermanus Oliemans/);
  assert.match(hermanus!.notes, /^De 3 kinderen die Herman bij Opoe had/);
  assert.match(hermanus!.notes, /bigamistische opa betaald\.$/);
  // The file has 829 person memos and 32 relation memos in total.
  assert.equal(r.persons.filter((p) => p.notes).length, 829);
  assert.equal(r.relations.filter((rel) => rel.notes).length, 32);
});

// Corpus counts for the data this parser version stopped dropping. Each
// number was verified against the source tables before the code was
// written; a change here means either a parser regression or a genuinely
// different backup file.
test("real .hzb: event kinds match the source SOORT counts", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  const byKind = new Map<EventKind, number>();
  for (const e of r.events) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);

  // Previously dropped outright.
  assert.equal(byKind.get("death_circumstance"), 78, "SOORT 13-23, manner of death");
  assert.equal(byKind.get("stillborn"), 4, "SOORT 11");
  // Previously mislabeled.
  assert.equal(byKind.get("church_wedding"), 108, "SOORT 27, was filed as banns");
  assert.equal(byKind.get("marriage_banns"), 72, "SOORT 24 + 25 only");
  assert.equal(byKind.get("marriage_witness"), 29, "SOORT 31, was in `other`");
  // Unchanged, asserted so a mapping edit can't silently move them.
  assert.equal(byKind.get("burial"), 499);
  assert.equal(byKind.get("cremation"), 36);
  assert.equal(byKind.get("divorce"), 78);
  assert.equal(byKind.get("baptism"), 1707);
  // Every doopgetuige row has a blank PERSOON and a HOORTBIJ pointing at
  // the baptism it witnessed. Before that link was followed all 174 were
  // dropped as orphans and this kind was permanently empty.
  assert.equal(byKind.get("witness_baptism"), 174);

  // Every remaining `other` row now carries its SOORT name.
  const others = r.events.filter((e) => e.kind === "other");
  assert.ok(others.length > 0);
  assert.ok(
    others.every((e) => e.specification !== ""),
    "unlabeled rows must at least name their SOORT"
  );
});

test("real .hzb: relationship endings come only from real evidence", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  assert.equal(
    r.relations.filter((rel) => rel.periodEnd.raw).length,
    68,
    "RELATIE.PERIODETOT, never read before this version"
  );
  assert.equal(r.relationEnds.length, 9, "SOORT 30 relatie-einde rows");

  // The union of all three end signals. The old rule (RELATIE=12 or
  // HUWELIJK=R) flagged 30 relations, only 8 of which had any evidence.
  const ended = new Set<number>();
  for (const rel of r.relations) if (rel.periodEnd.raw) ended.add(rel.id);
  for (const e of r.events) if (e.kind === "divorce" && e.relationId) ended.add(e.relationId);
  for (const e of r.relationEnds) ended.add(e.relationId);
  assert.equal(ended.size, 87);

  const oldRule = r.relations.filter((rel) => rel.rawType === "12" || rel.marriage === "R");
  assert.equal(oldRule.length, 30);
  assert.equal(
    oldRule.filter((rel) => ended.has(rel.id)).length,
    8,
    "22 live relationships were wrongly marked as ended"
  );
});

test("real .hzb: relationship types cover every partner edge with a source code", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  const counts: Record<string, number> = {};
  for (const rel of r.relations) {
    if (rel.type !== 1 && rel.type !== 2 && rel.type !== 9) continue;
    const type = partnerRelationshipTypeFor(rel.rawType, rel.marriage) ?? "null";
    counts[type] = (counts[type] ?? 0) + 1;
  }
  assert.deepEqual(counts, {
    married: 4434,
    church_married: 33,
    betrothed: 25,
    partnership: 1,
    living_together: 89,
    lat: 9,
    extramarital: 4,
  });
  assert.equal(Object.keys(r.relationTypeLabels).length, 17, "SOORTRELATIE rows");
});

test("real .hzb: memo pointers and place keys", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  // 17 VERMELDING rows carry an INFO memo pointer; 6 of them survive the
  // kind filter and the person/relation resolution. None may still look
  // like an "offset:length" token.
  assert.equal(r.events.filter((e) => /^\d+:\d+$/.test(e.info)).length, 0);
  assert.equal(r.events.filter((e) => e.info).length, 6);

  // PLAATSEN has no ID column — all 2,533 names, not one fake id-0 row.
  assert.equal(r.places.length, 2533);
  assert.equal(new Set(r.places.map((p) => p.name)).size, 2533);

  assert.equal(
    r.persons.filter((p) => p.deathDateIsBurial).length,
    251,
    "PERSOON.OVERLIJDEN='B'"
  );
});

test("real .hzb: canonical export is POC-compatible", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  const canon = toCanonical(r);
  assert.equal(canon.p.length, 13307);
  // Canonical skips "other"-typed relations (unmapped). After we fold 11
  // and 12 into partner(2), there should be no "other" left, so canonical
  // relation count equals parsed relation count.
  assert.equal(canon.r.length, r.relations.length);
  // Spot-check that person 1 survived canonicalization (name is private data).
  const root = canon.p.find((p) => p.i === 1);
  assert.ok(root);
  assert.ok(root!.n && root!.n.length > 0);
  assert.ok(root!.g === "M" || root!.g === "F" || root!.g === "U");
});
