import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges } from "../edge-routing";
import { SLOT } from "../types";
import { nuclearFamily, threeGenPedigree, cousins, deepPedigree } from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;
const STITCH = 1;

function pipeline(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV4(fx.indexes, allowed, gen, roles, fx.focal);
  const edges = routeEdges(fx.indexes, positions);
  return { positions, edges };
}

test("nuclear: per-child Bezier curves connect parents to children", () => {
  const fx = nuclearFamily();
  const { edges, positions } = pipeline(fx);
  const parentChildEdges = edges.filter((e) => e.kind === "parent-child");
  const coupleEdges = edges.filter((e) => e.kind === "couple");

  // F has 2 parents, S has 2 parents → 4 curves
  expect(parentChildEdges.length).toBe(4);
  expect(coupleEdges.length).toBe(1); // P1-P2 partner connector

  // Each curve start is at parent-bottom-stitched, end at child-top-stitched
  const cardBottomsStitched = new Set<number>();
  const cardTopsStitched = new Set<number>();
  const cardCenters = new Set<number>();
  for (const [, pos] of positions) {
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardTopsStitched.add(pos.y + STITCH);
    cardCenters.add(pos.x + HALF);
  }
  for (const e of parentChildEdges) {
    expect(cardBottomsStitched.has(e.points[1])).toBe(true);
    expect(cardTopsStitched.has(e.points[3])).toBe(true);
    expect(cardCenters.has(e.points[0])).toBe(true);
    expect(cardCenters.has(e.points[2])).toBe(true);
  }
});

test("EVERY edge connects to placed cards on cousins fixture", () => {
  const fx = cousins();
  const { edges, positions } = pipeline(fx);

  const cardCenters = new Set<number>();
  const cardBottomsStitched = new Set<number>();
  const cardTopsStitched = new Set<number>();
  const cardLeftsStitched = new Set<number>();
  const cardRightsStitched = new Set<number>();
  for (const [, pos] of positions) {
    cardCenters.add(pos.x + HALF);
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardTopsStitched.add(pos.y + STITCH);
    cardLeftsStitched.add(pos.x + STITCH);
    cardRightsStitched.add(pos.x + SLOT.SLOT_W - STITCH);
  }

  for (const e of edges) {
    if (e.kind === "parent-child") {
      expect(cardCenters.has(e.points[0])).toBe(true);
      expect(cardBottomsStitched.has(e.points[1])).toBe(true);
      expect(cardCenters.has(e.points[2])).toBe(true);
      expect(cardTopsStitched.has(e.points[3])).toBe(true);
    } else if (e.kind === "couple") {
      expect(cardRightsStitched.has(e.points[0])).toBe(true);
      expect(cardLeftsStitched.has(e.points[2])).toBe(true);
    }
  }
});

test("3-gen: every parent-child relationship in the data has a curve", () => {
  const fx = threeGenPedigree();
  const { edges, positions } = pipeline(fx);
  const parentChildEdges = edges.filter((e) => e.kind === "parent-child");

  // Count expected curves: each child has N parents in the data → N curves
  let expected = 0;
  for (const [childId] of positions) {
    const parents = (fx.indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    expected += parents.length;
  }
  expect(parentChildEdges.length).toBe(expected);
});

test("deep: every edge has finite integer coords", () => {
  const fx = deepPedigree();
  const { edges } = pipeline(fx);
  expect(edges.length).toBeGreaterThan(0);
  for (const e of edges) {
    for (const v of e.points) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Number.isInteger(v)).toBe(true);
    }
  }
});
