import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { computeWidths } from "../widths";
import { placeAncestors } from "../placement-ancestors";
import { placeDescendants } from "../placement-descendants";
import { SLOT } from "../types";
import { nuclearFamily, threeGenPedigree, cousins } from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;

function fullPlacement(fixture: { indexes: TreeIndexes; focal: string }) {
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
  placeDescendants(fixture.indexes, allowed, gen, widths, positions, fixture.focal);
  return { positions, gen };
}

test("nuclear: focal has no descendants — no new placements", () => {
  const fx = nuclearFamily();
  const { positions } = fullPlacement(fx);
  // F has no children, only siblings (which are ancestor-siblings, not
  // descendants). So no new positions added by the descendant pass.
  expect(positions.has("S")).toBe(false);
});

test("nuclear: place descendants from a parent who has 2 kids", () => {
  // Synthesize: place starting from P1 instead of F to exercise the
  // descendant pass.
  const fx = nuclearFamily();
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const widths = computeWidths(fx.indexes, allowed);

  const positions = new Map<string, { x: number; y: number }>();
  positions.set("P1", { x: 0, y: 0 });
  placeDescendants(fx.indexes, allowed, gen, widths, positions, "P1");

  // P2 (partner) placed adjacent to P1
  const p2 = positions.get("P2");
  expect(p2).toBeDefined();
  expect(p2!.x).toBe(SLOT.SLOT_W + SLOT.COUPLE_GAP);

  // Children F + S placed below couple
  const f = positions.get("F");
  const s = positions.get("S");
  expect(f).toBeDefined();
  expect(s).toBeDefined();

  // Both children at same y (one row below)
  expect(f!.y).toBe(SLOT.ROW_H);
  expect(s!.y).toBe(SLOT.ROW_H);

  // Children centered around couple-center
  const coupleCenter = SLOT.SLOT_W + SLOT.COUPLE_GAP / 2 + HALF; // wait: P1.x=0, P2.x=SLOT_W+COUPLE_GAP. centers: HALF, SLOT_W+COUPLE_GAP+HALF. midpoint: HALF+SLOT_W/2+COUPLE_GAP/2 = SLOT_W + COUPLE_GAP/2. Hmm let me recompute.
  const p1Center = HALF; // 120
  const p2Center = SLOT.SLOT_W + SLOT.COUPLE_GAP + HALF; // 240+30+120=390
  const expectedCoupleCenter = (p1Center + p2Center) / 2; // 255
  const childCenters = [f!, s!].map((c) => c.x + HALF).sort((a, b) => a - b);
  const childMidpoint = (childCenters[0] + childCenters[1]) / 2;
  expect(childMidpoint).toBeCloseTo(expectedCoupleCenter);

  // No overlap between F and S
  expect(Math.abs(f!.x - s!.x)).toBeGreaterThanOrEqual(SLOT.SLOT_W);
});

test("3-gen: every person placed (focal + ancestors + descendants)", () => {
  const fx = threeGenPedigree();
  const { positions } = fullPlacement(fx);
  for (const id of ["F", "Dad", "Mom", "GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
});

test("cousins: ancestors placed by Phase 4, descendants placed by Phase 5 — uncles/cousins not yet (Phase 6's job)", () => {
  const fx = cousins();
  const { positions } = fullPlacement(fx);
  // Ancestors + focal placed
  for (const id of ["F", "Dad", "Mom", "GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.has(id)).toBe(true);
  }
  // Uncles, aunts, cousins are NOT placed yet
  for (const id of ["PUncle", "MAunt", "PCousin1", "PCousin2", "MCousin1", "MCousin2"]) {
    expect(positions.has(id), `${id} should NOT yet be placed`).toBe(false);
  }
});
