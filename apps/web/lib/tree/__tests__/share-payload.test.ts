import { test, expect } from "vitest";
import { restrictPayloadToBranch } from "../share-payload";
import type { TreePayload, TreePerson, TreeRelation } from "../types";

// Same shape as pedigree-v3's branch-filter fixture: R is the branch
// root, married to P1. GP1/GP2 are R's parents (up — must not leak),
// SIB is R's sibling (sideways), C1/C2 are R's children, G1 is C1's
// child, S1 is C1's spouse (married in), SP is S1's parent (up through
// a married-in spouse — must not leak either).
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

test("keeps only the branch: root, spouse, descendants, married-in spouses", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 6);
  expect(result).not.toBeNull();
  const ids = result!.persons.map((p) => p.id).sort();
  expect(ids).toEqual(["C1", "C2", "G1", "P1", "R", "S1"]);
});

test("excludes people above or sideways of the root", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 6)!;
  const ids = new Set(result.persons.map((p) => p.id));
  for (const outside of ["GP1", "GP2", "SIB", "SP"]) {
    expect(ids.has(outside), `${outside} leaked into the branch`).toBe(false);
  }
});

test("relations are kept only when both endpoints are in the branch", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 6)!;
  // R-GP1 (kind 3, parent) and SIB-GP2 must be gone; R-P1, C1-S1, C1-R
  // etc. must remain.
  for (const rel of result.relations) {
    const ids = new Set(result.persons.map((p) => p.id));
    expect(ids.has(rel[0]), `${rel[0]} in a relation but not in persons`).toBe(true);
    expect(ids.has(rel[1]), `${rel[1]} in a relation but not in persons`).toBe(true);
  }
  expect(
    result.relations.some((r) => r[0] === "R" && r[1] === "GP1")
  ).toBe(false);
});

test("gensDown bounds the descent", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 1)!;
  const ids = result.persons.map((p) => p.id).sort();
  // One generation down: C1, C2 and P1 (root's spouse) and S1 (C1's
  // spouse) are in, but G1 (a grandchild) is past the bound.
  expect(ids).toEqual(["C1", "C2", "P1", "R", "S1"]);
});

test("a root that no longer exists in the payload resolves to null", () => {
  expect(restrictPayloadToBranch(fixture(), "nobody", 6)).toBeNull();
});

test("sanitizes each person: notes, raw dates and hidden are stripped", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 6)!;
  for (const p of result.persons) {
    expect(p.notes, `${p.id}.notes`).toBeNull();
    expect(p.birthRaw, `${p.id}.birthRaw`).toBeNull();
    expect(p.deathRaw, `${p.id}.deathRaw`).toBeNull();
    expect(p.hidden, `${p.id}.hidden`).toBe(false);
  }
});

test("keeps avatarPath for the route to sign, but strips the stale avatarUrl", () => {
  const result = restrictPayloadToBranch(fixture(), "R", 6)!;
  const r = result.persons.find((p) => p.id === "R")!;
  expect(r.avatarPath).toBe("R.jpg");
  expect(r.avatarUrl).toBeUndefined();
});
