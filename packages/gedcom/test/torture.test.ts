// L3 — adversarial corpus.
//
// One rule: parsing a hostile file must never throw and never hang. It
// produces warnings and whatever was salvageable. The entity/warning
// counts are snapshotted so a change in leniency shows up as a diff rather
// than as a silent behaviour change nobody notices until an import
// quietly loses people.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildDomain } from "../src/domain.js";
import { serializeGedcom } from "../src/serializer.js";
import { looksLikeGedcom } from "../src/sniff.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "torture");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".ged"))
  .sort();

test("the corpus is present", () => {
  assert.equal(files.length, 10, "regenerate with test/fixtures/torture/generate.ts");
});

for (const file of files) {
  test(`parses without throwing: ${file}`, () => {
    const buf = readFileSync(join(dir, file));
    const started = Date.now();
    const domain = buildDomain(buf);
    assert.ok(Date.now() - started < 5_000, "parsing must not hang");
    assert.ok(Array.isArray(domain.persons));
    // Whatever survived must also survive being written back out.
    assert.doesNotThrow(() => serializeGedcom(domain));
  });
}

// ─── snapshot ─────────────────────────────────────────────────────────
//
// persons / edges / distinct warning codes. Deliberately coarse: this is a
// tripwire for leniency changes, not a golden-file test of every warning.

const SNAPSHOT: Record<string, { persons: number; edges: number; codes: string[] }> = {
  "binary-garbage.ged": {
    persons: 2,
    edges: 0,
    codes: ["encoding_declared_mismatch", "line_malformed"],
  },
  "cyclic.ged": { persons: 3, edges: 3, codes: ["parent_child_cycle"] },
  "dangling-xrefs.ged": {
    persons: 1,
    edges: 0,
    codes: ["xref_dangling", "xref_duplicate"],
  },
  "deep-nesting.ged": { persons: 1, edges: 0, codes: ["cap_depth"] },
  "huge-conc.ged": { persons: 1, edges: 0, codes: ["notes_truncated"] },
  "level-jumps.ged": { persons: 2, edges: 0, codes: ["level_jump"] },
  "mixed-endings.ged": { persons: 2, edges: 0, codes: [] },
  "no-header.ged": { persons: 1, edges: 0, codes: ["missing_header"] },
  "truncated.ged": { persons: 2, edges: 0, codes: ["missing_trailer"] },
  "weird-names.ged": { persons: 7, edges: 0, codes: [] },
};

for (const [file, expected] of Object.entries(SNAPSHOT)) {
  test(`snapshot holds: ${file}`, () => {
    const domain = buildDomain(readFileSync(join(dir, file)));
    assert.equal(domain.persons.length, expected.persons, "persons");
    assert.equal(domain.edges.length, expected.edges, "edges");
    const codes = new Set(domain.warnings.map((w) => w.code));
    for (const code of expected.codes) {
      assert.ok(codes.has(code as never), `expected warning ${code}, got ${[...codes].join(", ")}`);
    }
  });
}

// ─── specific guarantees ──────────────────────────────────────────────

test("a truncated file still yields the records before the cut", () => {
  const d = buildDomain(readFileSync(join(dir, "truncated.ged")));
  assert.equal(d.persons[0].name, "Complete Person");
  assert.ok(d.warnings.some((w) => w.code === "missing_trailer"));
});

test("binary garbage does not swallow the records around it", () => {
  const d = buildDomain(readFileSync(join(dir, "binary-garbage.ged")));
  const names = d.persons.map((p) => p.surname).sort();
  assert.deepEqual(names, ["Garbage", "Garbage"]);
});

test("a cyclic tree imports whole and is reported, not repaired", () => {
  const d = buildDomain(readFileSync(join(dir, "cyclic.ged")));
  assert.equal(d.edges.filter((e) => e.kind === "parent_child").length, 3);
  const w = d.warnings.find((x) => x.code === "parent_child_cycle")!;
  assert.ok(w, "a cycle must be reported");
  assert.ok(Number(w.params?.length) >= 3);
});

test("a cyclic tree can still be exported", () => {
  const d = buildDomain(readFileSync(join(dir, "cyclic.ged")));
  const { text } = serializeGedcom(d);
  assert.ok(text.includes("0 TRLR"));
});

test("empty and malformed names do not produce broken rows", () => {
  const d = buildDomain(readFileSync(join(dir, "weird-names.ged")));
  for (const p of d.persons) {
    assert.equal(typeof p.name, "string");
    assert.ok(p.name.length <= 200, "name must fit the column");
    assert.ok(p.firstName.length <= 100);
    assert.ok(p.surname.length <= 100);
  }
  assert.equal(d.persons.find((p) => p.xref === "@I2@")?.surname, "OnlySurname");
  assert.equal(d.persons.find((p) => p.xref === "@I3@")?.firstName, "OnlyGiven");
});

test("every torture file is recognised by the sniffer, except the headerless one", () => {
  for (const file of files) {
    const buf = readFileSync(join(dir, file));
    const expected = file !== "no-header.ged";
    assert.equal(looksLikeGedcom(buf), expected, file);
  }
});

test("a huge CONC chain is capped rather than allowed to exhaust memory", () => {
  const d = buildDomain(readFileSync(join(dir, "huge-conc.ged")));
  assert.ok(d.persons[0].notes.length <= 10_000);
});
