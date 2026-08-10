import { test, expect } from "vitest";
import { restrictPayloadToShare } from "../share-payload";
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
