import { describe, test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges } from "../edge-routing";
import { lintLayout } from "../layout-lint";
import { SLOT } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
} from "./fixtures";
import type { TreeIndexes } from "../../indexes";
import type { RoutedEdge } from "../edge-routing";

function pipeline(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV4(fx.indexes, allowed, gen, roles, fx.focal);
  const edges = routeEdges(fx.indexes, positions);
  return { positions, edges };
}

describe("layout-lint on healthy fixtures", () => {
  // Deliberately NOT drawn from FIXTURE_REGISTRY (__tests__/fixtures.ts):
  // this runs `placeV4`, frozen legacy, which must not gain coverage as
  // a side effect of a V5 fixture landing in the registry. Same for
  // visual-zoom.test.ts.
  for (const { name, build } of [
    { name: "nuclear", build: nuclearFamily },
    { name: "3-gen", build: threeGenPedigree },
    { name: "cousins", build: cousins },
    { name: "deep", build: deepPedigree },
  ]) {
    test(`${name}: lint reports 0 broken edges, 0 overlaps, 0 cross-family bus collisions`, () => {
      const { positions, edges } = pipeline(build());
      const report = lintLayout(positions, edges);
      expect(report.brokenEdges).toEqual([]);
      expect(report.overlappingCards).toEqual([]);
      expect(report.crossFamilyBusCollisions).toEqual([]);
    });
  }
});

describe("Step 4: cross-family bus collision detection", () => {
  test("lint catches a manufactured pair of buses sharing y AND overlapping in x", () => {
    // Construct two bus edges by hand at the same y with overlapping x.
    // Use minimal positions so other lint checks don't fire.
    const positions = new Map<string, { x: number; y: number }>([
      ["A", { x: 0, y: 0 }],
      ["B", { x: 1000, y: 0 }],
    ]);
    const edges: RoutedEdge[] = [
      { kind: "bus", points: [100, 200, 500, 200] },
      { kind: "bus", points: [400, 200, 800, 200] }, // overlaps [400,500] at same y
    ];
    const report = lintLayout(positions, edges);
    expect(report.crossFamilyBusCollisions.length).toBe(1);
    expect(report.crossFamilyBusCollisions[0]).toMatchObject({
      y: 200,
      aRange: [100, 500],
      bRange: [400, 800],
    });
  });

  test("lint does NOT flag two buses at same y with non-overlapping x", () => {
    const positions = new Map<string, { x: number; y: number }>([
      ["A", { x: 0, y: 0 }],
    ]);
    const edges: RoutedEdge[] = [
      { kind: "bus", points: [100, 200, 300, 200] },
      { kind: "bus", points: [400, 200, 600, 200] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.crossFamilyBusCollisions).toEqual([]);
  });

  test("lint does NOT flag two buses at different y, even if x ranges overlap", () => {
    const positions = new Map<string, { x: number; y: number }>([
      ["A", { x: 0, y: 0 }],
    ]);
    const edges: RoutedEdge[] = [
      { kind: "bus", points: [100, 200, 500, 200] },
      { kind: "bus", points: [100, 204, 500, 204] }, // adjacent lane (LANE_STEP apart)
    ];
    const report = lintLayout(positions, edges);
    expect(report.crossFamilyBusCollisions).toEqual([]);
  });

  test("lint reports multiple collisions when N buses pile on one y", () => {
    const positions = new Map<string, { x: number; y: number }>([
      ["A", { x: 0, y: 0 }],
    ]);
    // Three buses all on y=200, all overlapping → C(3,2) = 3 pairs.
    const edges: RoutedEdge[] = [
      { kind: "bus", points: [0, 200, 500, 200] },
      { kind: "bus", points: [200, 200, 700, 200] },
      { kind: "bus", points: [400, 200, 900, 200] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.crossFamilyBusCollisions.length).toBe(3);
  });
});

describe("INV-3b: trunk-riser", () => {
  // One card at (0,0): card mid-y = CARD_H/2, card-bottom-stitched =
  // CARD_H - 1.
  const midY = SLOT.CARD_H / 2;
  const bottomStitched = SLOT.CARD_H - 1;
  const positions = new Map<string, { x: number; y: number }>([
    ["A", { x: 0, y: 0 }],
  ]);

  test("valid riser (couple-line y → trunk-start y) passes clean", () => {
    const edges: RoutedEdge[] = [
      { kind: "trunk-riser", points: [65, midY, 65, bottomStitched] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.brokenEdges).toEqual([]);
  });

  test("riser whose top y is not a card mid-y is flagged", () => {
    const edges: RoutedEdge[] = [
      { kind: "trunk-riser", points: [65, midY + 5, 65, bottomStitched] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.brokenEdges.length).toBeGreaterThan(0);
    expect(report.brokenEdges[0].reason).toMatch(/card mid-y/);
  });

  test("riser whose bottom y is not card-bottom-stitched is flagged", () => {
    const edges: RoutedEdge[] = [
      { kind: "trunk-riser", points: [65, midY, 65, bottomStitched - 1] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.brokenEdges.length).toBeGreaterThan(0);
    expect(report.brokenEdges[0].reason).toMatch(/card-bottom/);
  });

  test("non-vertical riser is flagged", () => {
    const edges: RoutedEdge[] = [
      { kind: "trunk-riser", points: [65, midY, 70, bottomStitched] },
    ];
    const report = lintLayout(positions, edges);
    expect(report.brokenEdges.length).toBeGreaterThan(0);
    expect(report.brokenEdges[0].reason).toMatch(/not vertical/);
  });
});

void SLOT;
