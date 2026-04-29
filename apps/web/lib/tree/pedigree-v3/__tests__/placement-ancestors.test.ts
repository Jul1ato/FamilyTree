import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { computeWidths } from "../widths";
import { placeAncestors } from "../placement-ancestors";
import { SLOT } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
} from "./fixtures";

const HALF = SLOT.SLOT_W / 2;
const single = SLOT.SLOT_W;
const couple = 2 * single + SLOT.COUPLE_GAP;

function setup(fixture: { indexes: ReturnType<typeof nuclearFamily>["indexes"]; focal: string }) {
  const allowed = new Set(fixture.indexes.personById.keys());
  const gen = assignGenerations(fixture.indexes, allowed);
  const widths = computeWidths(fixture.indexes, allowed);
  const positions = placeAncestors(
    fixture.indexes,
    allowed,
    gen,
    widths,
    fixture.focal
  );
  return { positions, gen };
}

test("nuclear: focal at (0, focalGen*ROW_H), parents centered above", () => {
  const fx = nuclearFamily();
  const { positions, gen } = setup(fx);

  const focalPos = positions.get(fx.focal);
  expect(focalPos).toBeDefined();
  expect(focalPos!.x).toBe(0);
  expect(focalPos!.y).toBe((gen.get(fx.focal) ?? 0) * SLOT.ROW_H);

  // P1 and P2 should be placed at the row above, symmetrically around focal.
  const p1 = positions.get("P1")!;
  const p2 = positions.get("P2")!;
  expect(p1).toBeDefined();
  expect(p2).toBeDefined();

  // Both parents at same y (gen-1 ROW_H above focal)
  expect(p1.y).toBe(focalPos!.y - SLOT.ROW_H);
  expect(p2.y).toBe(focalPos!.y - SLOT.ROW_H);

  // Couple centered around focal's card center (which is at HALF since
  // focal x=0 → center=HALF). Card centers should be at HALF ± distance/2.
  const focalCenter = focalPos!.x + HALF;
  const p1Center = p1.x + HALF;
  const p2Center = p2.x + HALF;
  expect((p1Center + p2Center) / 2).toBeCloseTo(focalCenter);

  // Parent on left should be left of focal, right one on the right.
  const [leftCard, rightCard] = p1.x < p2.x ? [p1, p2] : [p2, p1];
  expect(leftCard.x).toBeLessThan(focalCenter);
  expect(rightCard.x).toBeGreaterThan(focalCenter - SLOT.SLOT_W);

  // Card distance = SLOT_W + COUPLE_GAP (no subtrees above to widen)
  expect(rightCard.x - leftCard.x).toBe(SLOT.SLOT_W + SLOT.COUPLE_GAP);
});

test("3-gen: 4 grandparents above 2 parents above focal, all symmetric", () => {
  const fx = threeGenPedigree();
  const { positions } = setup(fx);

  const F = positions.get("F")!;
  expect(F.x).toBe(0);

  const Dad = positions.get("Dad")!;
  const Mom = positions.get("Mom")!;
  const dadCenter = Dad.x + HALF;
  const momCenter = Mom.x + HALF;
  // Couple centered over F's center (=HALF)
  expect((dadCenter + momCenter) / 2).toBeCloseTo(HALF);
  // Card distance = max(SLOT_W+COUPLE_GAP, (couple+couple)/2) = couple
  // Because Dad's subtree width = couple (2 grandparents), Mom's = couple.
  expect(Math.abs(momCenter - dadCenter)).toBe(couple);

  // 4 grandparents
  for (const id of ["GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.get(id)).toBeDefined();
  }

  // Grandparents on left side (Dad's side) are above Dad, centered around Dad
  const gp1 = positions.get("GP1")!;
  const gp2 = positions.get("GP2")!;
  const gp1Center = gp1.x + HALF;
  const gp2Center = gp2.x + HALF;
  expect((gp1Center + gp2Center) / 2).toBeCloseTo(dadCenter);
  expect(Math.abs(gp1Center - gp2Center)).toBe(SLOT.SLOT_W + SLOT.COUPLE_GAP);

  // Same on right side
  const gm1 = positions.get("GM1")!;
  const gm2 = positions.get("GM2")!;
  const gm1Center = gm1.x + HALF;
  const gm2Center = gm2.x + HALF;
  expect((gm1Center + gm2Center) / 2).toBeCloseTo(momCenter);

  // No card overlaps — every pair of cards in same gen has > 0 horizontal gap
  const gen2 = ["GP1", "GP2", "GM1", "GM2"].map((id) => positions.get(id)!.x).sort((a, b) => a - b);
  for (let i = 1; i < gen2.length; i++) {
    expect(gen2[i] - gen2[i - 1]).toBeGreaterThanOrEqual(SLOT.SLOT_W);
  }
});

test("deep: both lineages emerge symmetrically from focal (the V2 'Polish missing' bug doesn't recur)", () => {
  const fx = deepPedigree();
  const { positions } = setup(fx);

  // Focal at (0, ?)
  const F = positions.get("F")!;
  expect(F.x).toBe(0);

  // Dad and Mom should be placed symmetrically around focal
  const Dad = positions.get("Dad")!;
  const Mom = positions.get("Mom")!;
  const dadCenter = Dad.x + HALF;
  const momCenter = Mom.x + HALF;
  expect((dadCenter + momCenter) / 2).toBeCloseTo(HALF); // F's center

  // EVERY ancestor on both sides must be placed
  const allAncestors = [
    "Dad", "Mom",
    "LG1", "LG2", "RG1", "RG2",
    "LP1", "LP2", "LP3", "LP4",
    "RP1", "RP2", "RP3", "RP4",
    "LL1", "LL2", "LL3", "LL4", "LL5", "LL6", "LL7", "LL8",
    "RR1", "RR2", "RR3", "RR4", "RR5", "RR6", "RR7", "RR8",
  ];
  for (const id of allAncestors) {
    expect(positions.get(id), `${id} should be placed`).toBeDefined();
  }

  // No two cards in the same gen overlap
  const byGen = new Map<number, number[]>();
  for (const id of allAncestors) {
    const pos = positions.get(id)!;
    const arr = byGen.get(pos.y);
    if (arr) arr.push(pos.x);
    else byGen.set(pos.y, [pos.x]);
  }
  for (const [, xs] of byGen) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }
});

test("cousins fixture (only ancestors placed by this phase, cousins handled later)", () => {
  const fx = cousins();
  const { positions } = setup(fx);

  // Ancestors placed: F, Dad, Mom, GP1, GP2, GM1, GM2
  for (const id of ["F", "Dad", "Mom", "GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.get(id), `${id} should be placed`).toBeDefined();
  }
  // Ancestor-siblings (uncles/aunts) and cousins NOT placed by this phase
  for (const id of ["PUncle", "MAunt", "PCousin1", "PCousin2", "MCousin1", "MCousin2"]) {
    expect(positions.has(id), `${id} should NOT yet be placed`).toBe(false);
  }
});
