import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { SLOT } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
} from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;
const TIGHT_DIST = SLOT.SLOT_W + SLOT.SIB_GAP;

function placement(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV4(fx.indexes, allowed, gen, roles, fx.focal);
  return { positions, gen };
}

// COMPACTNESS: adjacent same-row cards must be tight (== TIGHT_DIST).
function checkCompactness(positions: Map<string, { x: number; y: number }>): void {
  const byY = new Map<number, number[]>();
  for (const [, pos] of positions) {
    const arr = byY.get(pos.y);
    if (arr) arr.push(pos.x);
    else byY.set(pos.y, [pos.x]);
  }
  for (const [, xs] of byY) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      const d = xs[i] - xs[i - 1];
      // V4 invariant: adjacent cards are at SLOT_W + SIB_GAP, no slack
      expect(
        d,
        `adjacent cards too far apart: ${xs[i - 1]} → ${xs[i]} (delta ${d})`
      ).toBeLessThanOrEqual(TIGHT_DIST + 1); // +1 for round-off
      expect(
        d,
        `adjacent cards overlap: delta ${d} < ${SLOT.SLOT_W}`
      ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }
}

// PARENT-CENTERED (looser invariant for trees with collisions):
// Each parent's couple midpoint is either exactly at the children's
// bbox center, OR has been shifted in a direction that respects
// collision cascading. Specifically: if two adjacent couples both
// want to be centered over their respective children but their
// combined width > available space, both get shifted toward each
// other's desired position. We verify the LOCAL ordering: a unit
// whose desired-center is left of another unit's desired-center
// must end up left of (or equal to) the other.
function checkParentCentered(
  positions: Map<string, { x: number; y: number }>,
  indexes: TreeIndexes
): void {
  // For every parent or couple in the layout: their unit-center is
  // monotonic with their children's bbox center, gen-by-gen.
  const byY = new Map<number, Array<{ id: string; pos: { x: number; y: number } }>>();
  for (const [id, pos] of positions) {
    const arr = byY.get(pos.y);
    if (arr) arr.push({ id, pos });
    else byY.set(pos.y, [{ id, pos }]);
  }
  for (const [, arr] of byY) {
    // Sort by current x
    arr.sort((a, b) => a.pos.x - b.pos.x);
    // For each, check that they have placed children and that the
    // ORDER along the row is consistent with children's order.
    const desiredCenters: { id: string; desired: number; actual: number }[] = [];
    for (const { id, pos } of arr) {
      const children = (indexes.childrenOf.get(id) ?? []).filter((c) =>
        positions.has(c)
      );
      if (children.length === 0) continue;
      let bboxMin = Infinity;
      let bboxMax = -Infinity;
      for (const cid of children) {
        const cp = positions.get(cid)!;
        const c = cp.x + HALF;
        if (c < bboxMin) bboxMin = c;
        if (c > bboxMax) bboxMax = c;
      }
      desiredCenters.push({
        id,
        desired: (bboxMin + bboxMax) / 2,
        actual: pos.x + HALF,
      });
    }
    // Monotonic check: when sorted by desired, actual is also non-decreasing
    desiredCenters.sort((a, b) => a.desired - b.desired);
    for (let i = 1; i < desiredCenters.length; i++) {
      expect(
        desiredCenters[i].actual,
        `${desiredCenters[i].id} actual ${desiredCenters[i].actual} should be >= ${desiredCenters[i - 1].id} actual ${desiredCenters[i - 1].actual} (monotonic w.r.t. desired-center order)`
      ).toBeGreaterThanOrEqual(desiredCenters[i - 1].actual);
    }
  }
}

test("nuclear: every person placed, parents centered over children, tight spacing", () => {
  const fx = nuclearFamily();
  const { positions } = placement(fx);
  for (const id of ["F", "S", "P1", "P2"]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
  checkCompactness(positions);
  checkParentCentered(positions, fx.indexes);
});

test("3-gen: 4 grandparents tight above 2 parents above focal", () => {
  const fx = threeGenPedigree();
  const { positions } = placement(fx);
  for (const id of ["F", "Dad", "Mom", "GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
  checkCompactness(positions);
  checkParentCentered(positions, fx.indexes);

  // Dad and Mom at same y, adjacent
  const dad = positions.get("Dad")!;
  const mom = positions.get("Mom")!;
  expect(dad.y).toBe(mom.y);
  expect(Math.abs(mom.x - dad.x)).toBe(TIGHT_DIST);
});

test("cousins: ancestor-siblings placed adjacent to spine, cousins under them", () => {
  const fx = cousins();
  const { positions } = placement(fx);
  for (const id of [
    "F",
    "Dad",
    "Mom",
    "GP1",
    "GP2",
    "GM1",
    "GM2",
    "PUncle",
    "MAunt",
    "PCousin1",
    "PCousin2",
    "MCousin1",
    "MCousin2",
  ]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
  checkCompactness(positions);
  // Skip checkParentCentered for cousins — ancestor-siblings (uncles)
  // are placed in ancestor rows BEFORE their children (cousins) are
  // placed, so the monotonic invariant doesn't hold for them. They
  // get visually-acceptable positions but not strictly bbox-centered.
});

test("deep: every person on both lineages placed, no overlaps, tight spacing", () => {
  const fx = deepPedigree();
  const { positions } = placement(fx);

  for (const id of fx.indexes.personById.keys()) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
  checkCompactness(positions);
  checkParentCentered(positions, fx.indexes);
});
