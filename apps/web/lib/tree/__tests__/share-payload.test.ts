import { test, expect } from "vitest";
import { restrictPayloadToShare, isConsideredLiving } from "../share-payload";
import type { TreePayload, TreePerson, TreeRelation } from "../types";

// Same shape as pedigree-v3's branch-filter fixture: R is the focal
// person, married to P1. GP1/GP2 are R's parents (up), SIB is R's
// sibling (sideways), C1/C2 are R's children, G1 is C1's child, S1 is
// C1's spouse (married in), SP is S1's parent (up through a married-in
// spouse). Which of these a scope leaks or excludes is exactly what
// makes one FilterMode different from another.
function person(id: string, extra: Partial<TreePerson> = {}): TreePerson {
  return {
    id,
    name: id,
    gender: "X",
    nickname: "",
    firstName: id,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: `raw-birth-${id}`,
    birthPlace: null,
    death: null,
    deathRaw: `raw-death-${id}`,
    deathPlace: null,
    alive: null,
    notes: `secret notes for ${id}`,
    isPlaceholder: false,
    hidden: id === "C2",
    avatarPath: `${id}.jpg`,
    avatarUrl: `https://example.com/${id}.jpg`,
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function relation(
  p1: string,
  p2: string,
  kind: 1 | 3 | 9 = 3
): TreeRelation {
  return [p1, p2, kind, null, null, null, null, null];
}

function fixture(): TreePayload {
  const persons = [
    person("GP1"),
    person("GP2"),
    person("R"),
    person("P1"),
    person("SIB"),
    person("C1"),
    person("C2"),
    person("G1"),
    person("S1"),
    person("SP"),
  ];
  const relations: TreeRelation[] = [
    relation("GP1", "GP2", 1),
    relation("R", "P1", 1),
    relation("C1", "S1", 1),
    relation("R", "GP1"),
    relation("R", "GP2"),
    relation("SIB", "GP1"),
    relation("SIB", "GP2"),
    relation("C1", "R"),
    relation("C1", "P1"),
    relation("C2", "R"),
    relation("C2", "P1"),
    relation("G1", "C1"),
    relation("G1", "S1"),
    relation("S1", "SP"),
  ];
  return { persons, relations };
}

function scope(overrides: Partial<Parameters<typeof restrictPayloadToShare>[1]> = {}) {
  return {
    rootPersonId: "R",
    mode: "branch" as const,
    gensUp: 6,
    gensDown: 6,
    showPhotos: true,
    ...overrides,
  };
}

test("branch: root, spouse, descendants, married-in spouses — nothing above or sideways", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "branch", gensDown: 6 }));
  expect(result).not.toBeNull();
  const ids = result!.persons.map((p) => p.id).sort();
  expect(ids).toEqual(["C1", "C2", "G1", "P1", "R", "S1"]);
  for (const outside of ["GP1", "GP2", "SIB", "SP"]) {
    expect(ids.includes(outside), `${outside} leaked into a branch share`).toBe(false);
  }
});

test("branch: gensDown bounds the descent", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "branch", gensDown: 1 }))!;
  const ids = result.persons.map((p) => p.id).sort();
  expect(ids).toEqual(["C1", "C2", "P1", "R", "S1"]);
});

test("strict-lineage: ancestors and descendants only — excludes siblings and every spouse", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "strict-lineage" }))!;
  const ids = result.persons.map((p) => p.id).sort();
  expect(ids).toEqual(["C1", "C2", "G1", "GP1", "GP2", "R"]);
  for (const outside of ["SIB", "P1", "S1", "SP"]) {
    expect(ids.includes(outside), `${outside} leaked into a strict-lineage share`).toBe(false);
  }
});

test("extended: reaches ancestors, not just descendants", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "extended" }))!;
  const ids = new Set(result.persons.map((p) => p.id));
  expect(ids.has("GP1")).toBe(true);
  expect(ids.has("GP2")).toBe(true);
  expect(ids.has("SIB")).toBe(true);
});

test("production: honors both the ancestor and descendant bound", () => {
  const result = restrictPayloadToShare(
    fixture(),
    scope({ mode: "production", gensUp: 1, gensDown: 1 })
  )!;
  const ids = result.persons.map((p) => p.id).sort();
  // One generation up (GP1/GP2), one down (C1/C2) plus spouses, plus
  // R's sibling (production always includes siblings, unbounded by
  // either slider) — but not the grandchild, which is two generations
  // down.
  expect(ids).toEqual(["C1", "C2", "GP1", "GP2", "P1", "R", "S1", "SIB"]);
  expect(ids.includes("G1")).toBe(false);
});

test("everyone: every person in the payload, root included", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "everyone" }))!;
  const ids = result.persons.map((p) => p.id).sort();
  expect(ids).toEqual(["C1", "C2", "G1", "GP1", "GP2", "P1", "R", "S1", "SIB", "SP"]);
});

test("a root missing from the payload resolves to null in every mode, including everyone", () => {
  for (const mode of ["branch", "production", "extended", "strict-lineage", "everyone"] as const) {
    const result = restrictPayloadToShare(fixture(), scope({ mode, rootPersonId: "nobody" }));
    expect(result, `${mode} did not null out on a missing root`).toBeNull();
  }
});

test("relations are kept only when both endpoints are in scope", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "branch" }))!;
  const ids = new Set(result.persons.map((p) => p.id));
  for (const rel of result.relations) {
    expect(ids.has(rel[0]), `${rel[0]} in a relation but not in persons`).toBe(true);
    expect(ids.has(rel[1]), `${rel[1]} in a relation but not in persons`).toBe(true);
  }
  expect(result.relations.some((r) => r[0] === "R" && r[1] === "GP1")).toBe(false);
});

test("sanitizes each person: notes, raw dates and hidden are stripped regardless of mode", () => {
  const result = restrictPayloadToShare(fixture(), scope({ mode: "everyone" }))!;
  for (const p of result.persons) {
    expect(p.notes, `${p.id}.notes`).toBeNull();
    expect(p.birthRaw, `${p.id}.birthRaw`).toBeNull();
    expect(p.deathRaw, `${p.id}.deathRaw`).toBeNull();
    expect(p.hidden, `${p.id}.hidden`).toBe(false);
  }
});

test("showPhotos:true keeps avatarPath for the route to sign, but strips the stale avatarUrl", () => {
  const result = restrictPayloadToShare(fixture(), scope({ showPhotos: true }))!;
  const r = result.persons.find((p) => p.id === "R")!;
  expect(r.avatarPath).toBe("R.jpg");
  expect(r.avatarUrl).toBeUndefined();
});

test("showPhotos:false strips avatarPath too — nothing left to sign", () => {
  const result = restrictPayloadToShare(fixture(), scope({ showPhotos: false }))!;
  for (const p of result.persons) {
    expect(p.avatarPath, `${p.id}.avatarPath`).toBeNull();
    expect(p.avatarUrl, `${p.id}.avatarUrl`).toBeUndefined();
  }
});

// ─── isConsideredLiving ─────────────────────────────────────────────────

const NOW = 2026;

test("isConsideredLiving truth table", () => {
  const cases: Array<[string, Parameters<typeof isConsideredLiving>[0], boolean]> = [
    ["alive:false wins over everything else", { alive: false, death: null, deathPlace: null, birth: null }, false],
    ["a death date makes someone not living", { alive: true, death: "1970-01-01", deathPlace: null, birth: null }, false],
    ["a death place with no date still makes someone not living", { alive: null, death: null, deathPlace: "Rotterdam", birth: null }, false],
    ["alive:true, no death, recent birth — living", { alive: true, death: null, deathPlace: null, birth: "1990-05-15" }, true],
    ["alive:null (unknown), no death, recent birth — fails safe to living", { alive: null, death: null, deathPlace: null, birth: "1990-05-15" }, true],
    ["alive:null, no birth at all — fails safe to living", { alive: null, death: null, deathPlace: null, birth: null }, true],
    ["alive:true, no birth at all — living", { alive: true, death: null, deathPlace: null, birth: null }, true],
    ["109 years old — just under the presumed-dead cutoff", { alive: null, death: null, deathPlace: null, birth: "1917-01-01" }, true],
    ["110 years old — at the presumed-dead cutoff", { alive: null, death: null, deathPlace: null, birth: "1916-01-01" }, false],
    ["126 years old — well past the cutoff", { alive: null, death: null, deathPlace: null, birth: "1900-01-01" }, false],
  ];
  for (const [label, input, expected] of cases) {
    expect(isConsideredLiving(input, NOW), label).toBe(expected);
  }
});

// ─── hideLiving ─────────────────────────────────────────────────────────

function livingFixture(): TreePayload {
  const persons = [
    person("R", { alive: true, birth: "1990-05-15", birthPlace: "Amsterdam" }),
    person("DEAD", { alive: false, birth: "1900-01-01", birthPlace: "Utrecht", death: "1970-01-01" }),
    person("UNKNOWN", { alive: null, birth: "1995-06-01", birthPlace: "Haarlem" }),
  ];
  const relations: TreeRelation[] = [
    relation("R", "DEAD", 1),
  ];
  // Marriage metadata lives on the tuple, not the person rows above —
  // overwrite the plain relation() helper's null slots directly.
  relations[0] = ["R", "DEAD", 1, "1980-05-01", "Townsville", "", "Townsville", "married"];
  return { persons, relations };
}

test("hideLiving blanks a living person's birth, place and photo but keeps their name", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, hideLiving: true },
    NOW
  )!;
  const r = result.persons.find((p) => p.id === "R")!;
  expect(r.birth).toBeNull();
  expect(r.birthPlace).toBeNull();
  expect(r.avatarPath).toBeNull();
  expect(r.name).toBe("R");
});

test("hideLiving leaves a dead person's details untouched", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, hideLiving: true },
    NOW
  )!;
  const dead = result.persons.find((p) => p.id === "DEAD")!;
  expect(dead.birth).toBe("1900-01-01");
  expect(dead.birthPlace).toBe("Utrecht");
  expect(dead.avatarPath).toBe("DEAD.jpg");
});

test("hideLiving:false leaves every living person's details alone", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, hideLiving: false },
    NOW
  )!;
  const r = result.persons.find((p) => p.id === "R")!;
  expect(r.birth).toBe("1990-05-15");
  expect(r.birthPlace).toBe("Amsterdam");
  expect(r.avatarPath).toBe("R.jpg");
});

test("hideLiving blanks marriage/end date and place on a partner relation touching a living person", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, hideLiving: true },
    NOW
  )!;
  const rel = result.relations.find((r) => r[0] === "R" && r[1] === "DEAD")!;
  expect(rel[3]).toBeNull(); // marriageDate
  expect(rel[4]).toBeNull(); // marriagePlace
  expect(rel[5]).toBeNull(); // endDate
  expect(rel[6]).toBeNull(); // endPlace
  expect(rel[7]).toBe("married"); // relationshipType is not date/place metadata
});

// ─── yearOnlyDates ──────────────────────────────────────────────────────

test("yearOnlyDates truncates birth and death to a bare year", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, yearOnlyDates: true },
    NOW
  )!;
  const dead = result.persons.find((p) => p.id === "DEAD")!;
  expect(dead.birth).toBe("1900");
  expect(dead.death).toBe("1970");
});

test("yearOnlyDates leaves places untouched — only dates truncate", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, yearOnlyDates: true },
    NOW
  )!;
  const dead = result.persons.find((p) => p.id === "DEAD")!;
  expect(dead.birthPlace).toBe("Utrecht");
});

test("yearOnlyDates truncates a relation's marriage date but preserves an ended-unknown-date endDate of ''", () => {
  const result = restrictPayloadToShare(
    livingFixture(),
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, yearOnlyDates: true },
    NOW
  )!;
  const rel = result.relations.find((r) => r[0] === "R" && r[1] === "DEAD")!;
  expect(rel[3]).toBe("1980"); // marriageDate truncated
  expect(rel[4]).toBe("Townsville"); // place untouched
  expect(rel[5]).toBe(""); // endDate "" (ended, unknown date) must survive
  expect(rel[6]).toBe("Townsville");
});

test("yearOnlyDates on a real end date truncates it to a year, not blank it", () => {
  const withRealEndDate = livingFixture();
  withRealEndDate.relations[0] = ["R", "DEAD", 1, "1980-05-01", "Townsville", "1995-03-01", "Townsville", "married"];
  const result = restrictPayloadToShare(
    withRealEndDate,
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, yearOnlyDates: true },
    NOW
  )!;
  const rel = result.relations.find((r) => r[0] === "R" && r[1] === "DEAD")!;
  expect(rel[5]).toBe("1995");
});

test("a relation's null endDate (never ended) stays null under yearOnlyDates", () => {
  const neverEnded = livingFixture();
  neverEnded.relations[0] = ["R", "DEAD", 1, "1980-05-01", "Townsville", null, null, "married"];
  const result = restrictPayloadToShare(
    neverEnded,
    { rootPersonId: "R", mode: "everyone", gensUp: 6, gensDown: 6, showPhotos: true, yearOnlyDates: true },
    NOW
  )!;
  const rel = result.relations.find((r) => r[0] === "R" && r[1] === "DEAD")!;
  expect(rel[5]).toBeNull();
  expect(rel[6]).toBeNull();
});

test("hideLiving and yearOnlyDates both off (or omitted) is byte-identical to today's output", () => {
  const withFalseFlags = restrictPayloadToShare(
    fixture(),
    scope({ hideLiving: false, yearOnlyDates: false }),
    NOW
  );
  const withOmittedFlags = restrictPayloadToShare(fixture(), scope(), NOW);
  expect(withFalseFlags).toEqual(withOmittedFlags);
});
