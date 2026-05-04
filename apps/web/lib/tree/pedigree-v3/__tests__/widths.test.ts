import { test, expect } from "vitest";
import { computeWidths } from "../widths";
import { SLOT } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
  cycle,
} from "./fixtures";

const single = SLOT.SLOT_W;
const couple = 2 * single + SLOT.COUPLE_GAP;

function allowedAll(indexes: { personById: Map<string, unknown> }): Set<string> {
  return new Set(indexes.personById.keys());
}

test("nuclear: ancestorTreeWidth(focal) = 2 parents = couple width", () => {
  const { indexes, focal } = nuclearFamily();
  const w = computeWidths(indexes, allowedAll(indexes));
  // Focal's ancestor tree above = 2 parents side by side = couple
  expect(w.ancestorTreeWidth(focal)).toBe(couple);
});

test("3-gen: ancestorTreeWidth(focal) = 4 grandparents in 2 couples", () => {
  const { indexes, focal } = threeGenPedigree();
  const w = computeWidths(indexes, allowedAll(indexes));
  // Each parent's ancestor width = 2 grandparents = couple
  // Both parents combined = couple + COUPLE_GAP + couple
  const expected = couple + SLOT.COUPLE_GAP + couple;
  expect(w.ancestorTreeWidth(focal)).toBe(expected);
});

test("nuclear: descendantTreeWidth(focal) = single (no kids)", () => {
  const { indexes, focal } = nuclearFamily();
  const w = computeWidths(indexes, allowedAll(indexes));
  // Focal has no kids and no partner → just SLOT_W
  expect(w.descendantTreeWidth(focal)).toBe(single);
});

test("nuclear: descendantTreeWidth(parent) = couple + 2 kids", () => {
  const { indexes } = nuclearFamily();
  const w = computeWidths(indexes, allowedAll(indexes));
  // P1 has partner P2, kids F + S
  // selfWidth = couple
  // childrenTotal = 2 * single + SIB_GAP
  // expected = max(couple, childrenTotal)
  const childrenTotal = 2 * single + SLOT.SIB_GAP;
  const expected = Math.max(couple, childrenTotal);
  expect(w.descendantTreeWidth("P1")).toBe(expected);
});

test("cousins: ancestor width includes nothing about cousins (cousins are siblings of ancestors)", () => {
  // Cousins live as siblings at each ancestor level. ancestorTreeWidth
  // only computes the vertical column above. Sibling-of-ancestor
  // (uncle) widths come into play separately in placement, not in
  // this width computation. So this test verifies that.
  const { indexes, focal } = cousins();
  const w = computeWidths(indexes, allowedAll(indexes));
  // Focal's column: focal + 2 parents + 4 grandparents = same as 3-gen
  const expected = couple + SLOT.COUPLE_GAP + couple;
  expect(w.ancestorTreeWidth(focal)).toBe(expected);
});

test("deep: 4 generations of ancestors widen exponentially", () => {
  const { indexes, focal } = deepPedigree();
  const w = computeWidths(indexes, allowedAll(indexes));
  // Focal at gen 4 (count from 0).
  // gen 1 (parents): 2 persons → couple
  // gen 2 (grandparents): 4 persons → 2 couples + gap
  // gen 3 (g-grandparents): 8 persons → 4 couples + 3 gaps
  // gen 4 (gg-grandparents): 16 persons → 8 couples + 7 gaps
  // ancestorTreeWidth doubles roughly each gen above
  const w_gen0 = single;                                              // any leaf
  const w_gen1 = couple;                                              // 2 grandparents combined
  const w_gen2 = w_gen1 + SLOT.COUPLE_GAP + w_gen1;                  // 2 such couples
  const w_gen3 = w_gen2 + SLOT.COUPLE_GAP + w_gen2;
  void w_gen0; void w_gen3;
  // Dad's parents are LG1+LG2 — each LG is the merge of 2 great-greats above
  // Dad's width = LG1_width + COUPLE_GAP + LG2_width
  // LG1.width = LP1.width + COUPLE_GAP + LP2.width
  //          = couple + COUPLE_GAP + couple  (since LP1 has 2 great-greats LL1+LL2)
  //          = w_gen2
  // Dad.width = w_gen2 + COUPLE_GAP + w_gen2 = w_gen3
  // Focal.width = Dad + COUPLE_GAP + Mom = w_gen3 + COUPLE_GAP + w_gen3
  const expected = w_gen3 + SLOT.COUPLE_GAP + w_gen3;
  expect(w.ancestorTreeWidth(focal)).toBe(expected);
});

test("cycle: width computation terminates", () => {
  const { indexes, focal } = cycle();
  const w = computeWidths(indexes, allowedAll(indexes));
  // No infinite recursion; returns SOME finite width
  const result = w.ancestorTreeWidth(focal);
  expect(result).toBeGreaterThan(0);
  expect(result).toBeLessThan(10000);
});

test("memoization: repeated queries return same value", () => {
  const { indexes, focal } = threeGenPedigree();
  const w = computeWidths(indexes, allowedAll(indexes));
  const a = w.ancestorTreeWidth(focal);
  const b = w.ancestorTreeWidth(focal);
  expect(a).toBe(b);
});
