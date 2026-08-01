import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseHzbFile } from "../src/index.js";
import { toCanonical } from "../src/canonical.js";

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

test("real .hzb: canonical export is POC-compatible", { skip: !hasRealFile }, () => {
  const r = parseHzbFile(REAL_FILE);
  const canon = toCanonical(r);
  assert.equal(canon.p.length, 13307);
  // Canonical skips "other"-typed relations (unmapped). After we fold 11
  // and 12 into partner(2), there should be no "other" left, so canonical
  // relation count equals parsed relation count.
  assert.equal(canon.r.length, r.relations.length);
  // Spot-check the root person from the dataset.
  const root = canon.p.find((p) => p.i === 1);
  assert.ok(root);
  assert.match(root!.n, /Tjeerd Pieter/);
  assert.equal(root!.g, "M");
});
