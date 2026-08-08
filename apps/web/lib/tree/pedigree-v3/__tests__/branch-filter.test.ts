import { test, expect } from "vitest";
import { computeRelatedSet, computePedigreeLayoutV3 } from "../index";
import type { TreeIndexes } from "../../indexes";
import { threeGenPedigree } from "./fixtures";
import type { TreePerson } from "../../types";

// The "branch" filter — the one mode with no upward component. It exists
// for the case that prompted it: a shared family tree in which one line
// (a sister who married out, her children and their families) needs to be
// lifted out, printed and shared on its own, without the rest of the tree
// travelling with it.
//
// The two things these tests hold down are the two ways such a set leaks:
// upward through the root's parents, and sideways through a married-in
// spouse's other marriage.

// Branch fixture. R is the branch root, married to P1.
//
//   GP1 + GP2          ← R's parents, and SIB's
//        │
//    ┌───┴───┐
//    R + P1  SIB       P1 also has X1, by an earlier partner EX
//    │
//  ┌─┴──┐
//  C1   C2             C1 married S1, whose parent is SP
//  │
//  G1
//
// The branch of R is {R, P1, C1, C2, G1, S1}: R's line and the people who
// married into it. GP1/GP2 are up, SIB is sideways, SP is up through a
// married-in spouse, and X1/EX are P1's other family — none belong.
function branchFixture(): TreeIndexes {
  return build((b) =>
    b
      .add("GP1").add("GP2").add("R").add("P1").add("SIB")
      .add("C1").add("C2").add("G1").add("S1").add("SP")
      .add("X1").add("EX")
      .partner("GP1", "GP2")
      .partner("R", "P1")
      .partner("C1", "S1")
      .partner("P1", "EX")
      .parent("R", "GP1").parent("R", "GP2")
      .parent("SIB", "GP1").parent("SIB", "GP2")
      .parent("C1", "R").parent("C1", "P1")
      .parent("C2", "R").parent("C2", "P1")
      .parent("G1", "C1").parent("G1", "S1")
      .parent("S1", "SP")
      .parent("X1", "P1").parent("X1", "EX")
  );
}

test("branch = root, partners, descendants, descendants' spouses", () => {
  const ix = branchFixture();
  const set = computeRelatedSet(ix, "R", "branch");
  expect(sorted(set)).toEqual(["C1", "C2", "G1", "P1", "R", "S1"]);
});

test("branch does not walk up through the root's parents", () => {
  const set = computeRelatedSet(branchFixture(), "R", "branch");
  for (const up of ["GP1", "GP2", "SIB"]) {
    expect(set.has(up), `${up} is above the branch root`).toBe(false);
  }
});

// The leak this mode is most exposed to. P1 married into the branch and
// has an earlier family (EX, X1) that has nothing to do with R's line. A
// spouse hop taken over the whole set rather than the blood set reaches
// EX through P1, and from EX the layout would pull in a second family.
test("branch does not walk sideways into a married-in spouse's other family", () => {
  const set = computeRelatedSet(branchFixture(), "R", "branch");
  expect(set.has("EX")).toBe(false);
  expect(set.has("X1")).toBe(false);
  // Same rule one row down: S1 married in, so S1's parent stays out.
  expect(set.has("SP")).toBe(false);
});

test("branch keeps every marriage of the root", () => {
  const ix = build((b) =>
    b
      .add("R").add("P1").add("P2").add("C1").add("C2")
      .partner("R", "P1").partner("R", "P2")
      .parent("C1", "R").parent("C1", "P1")
      .parent("C2", "R").parent("C2", "P2")
  );
  // Both marriages, both sets of children — a remarried root shows the
  // whole family, not the first family.
  expect(sorted(computeRelatedSet(ix, "R", "branch"))).toEqual([
    "C1", "C2", "P1", "P2", "R",
  ]);
});

test("branch of a childless couple is the couple", () => {
  const ix = build((b) => b.add("R").add("P1").partner("R", "P1"));
  expect(sorted(computeRelatedSet(ix, "R", "branch"))).toEqual(["P1", "R"]);
});

test("gensDown bounds the descent, and spouses come with the last row", () => {
  const ix = branchFixture();
  // One generation down: C1 and C2 are in, so C1's spouse S1 is too, but
  // their child G1 is past the bound.
  expect(sorted(computeRelatedSet(ix, "R", "branch", { gensDown: 1 }))).toEqual(
    ["C1", "C2", "P1", "R", "S1"]
  );
  // Zero: nobody below the root, but the root's own marriage stands.
  expect(sorted(computeRelatedSet(ix, "R", "branch", { gensDown: 0 }))).toEqual(
    ["P1", "R"]
  );
});

test("branch from a leaf descendant is that person's own family", () => {
  const set = computeRelatedSet(branchFixture(), "C1", "branch");
  expect(sorted(set)).toEqual(["C1", "G1", "S1"]);
});

// Locks the existing contract at index.ts:101 — an unknown focal is a
// single-element set in every mode, not a crash and not the whole tree.
test("unknown focal yields just that id", () => {
  const set = computeRelatedSet(branchFixture(), "nobody", "branch");
  expect(sorted(set)).toEqual(["nobody"]);
});

test("a dangling relation does not re-enter the set", () => {
  const ix = branchFixture();
  // What a hidden-stripped payload looks like: C2 is gone from
  // personById, but R still lists them as a child.
  ix.personById.delete("C2");
  const set = computeRelatedSet(ix, "R", "branch");
  expect(set.has("C2")).toBe(false);
});

// ── Pipeline ─────────────────────────────────────────────────────────
// A branch has no ancestors, so classifyLineage only ever assigns
// focal / descendant / spouse roles and placeV5's descendant sub-solver
// places the whole set. These check that end-to-end rather than assuming
// it: every allowed person gets a card, the focal is the top row, and
// the layout lints clean.

test("branch pipeline places every allowed person, focal at the top", () => {
  const ix = branchFixture();
  const allowed = computeRelatedSet(ix, "R", "branch");
  const layout = computePedigreeLayoutV3(ix, {
    focusedId: "R",
    mode: "branch",
    placement: "v5",
  });
  expect(layout.nodes.size).toBe(allowed.size);
  for (const id of allowed) {
    expect(layout.nodes.has(id), `${id} has no card`).toBe(true);
  }
  // Nothing above the root: the branch starts at generation 0 and grows
  // down, which is what lets the print page paginate top to bottom.
  expect(layout.minGen).toBe(0);
  expect(layout.maxGen).toBe(2);
  expect(layout.genSpan).toBe(3);
  expect(layout.lint.brokenEdges).toEqual([]);
  expect(layout.lint.overlappingCards).toEqual([]);
  expect(layout.lint.crossFamilyBusCollisions).toEqual([]);
});

test("branch pipeline on an ancestors-only fixture is the focal alone", () => {
  // threeGenPedigree's focal is the youngest person in it. Nothing below
  // them, no partner — the branch is one card, and the pipeline must
  // still produce a valid layout rather than the EMPTY sentinel.
  const fx = threeGenPedigree();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
    placement: "v5",
  });
  expect([...layout.nodes.keys()]).toEqual([fx.focal]);
  expect(layout.genSpan).toBe(1);
});

// ── helpers ──────────────────────────────────────────────────────────

const sorted = (s: Set<string>) => [...s].sort();

interface B {
  add(id: string): B;
  parent(child: string, parent: string): B;
  partner(a: string, b: string): B;
}

// A local builder rather than fixtures.ts's: these graphs exist to probe
// one filter's boundaries, and enrolling them in the shared registry
// would pull them into the snapshot and metrics suites, where they mean
// nothing.
function build(fn: (b: B) => B): TreeIndexes {
  const personById = new Map<string, TreePerson>();
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string) => {
    const arr = m.get(k);
    if (arr) arr.push(v);
    else m.set(k, [v]);
  };
  const b: B = {
    add(id) {
      personById.set(id, {
        id,
        name: id,
        gender: "X",
        nickname: "",
        firstName: id,
        middleName: "",
        surname: "",
        birth: null,
        birthRaw: null,
        birthPlace: null,
        death: null,
        deathRaw: null,
        deathPlace: null,
        alive: null,
        notes: null,
        isPlaceholder: false,
        avatarPath: null,
        updatedAt: "2026-01-01T00:00:00Z",
      });
      return b;
    },
    parent(child, parent) {
      push(parentsOf, child, parent);
      push(childrenOf, parent, child);
      return b;
    },
    partner(x, y) {
      push(partnersOf, x, y);
      push(partnersOf, y, x);
      return b;
    },
  };
  fn(b);
  return { personById, parentsOf, childrenOf, partnersOf, partnerMarriage: new Map() };
}
