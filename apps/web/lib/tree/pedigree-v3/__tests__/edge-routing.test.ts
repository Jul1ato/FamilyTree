import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges, claimLane } from "../edge-routing";
import {
  SLOT,
  LANE_COUNT,
  LANE_STEP,
  LANE_BASE_OFFSET,
} from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
  eightFamiliesOneGen,
} from "./fixtures";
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

test("nuclear: one trunk + one bus + N drops per family group + one couple connector", () => {
  const fx = nuclearFamily();
  const { edges } = pipeline(fx);
  const trunks = edges.filter((e) => e.kind === "trunk");
  const buses = edges.filter((e) => e.kind === "bus");
  const drops = edges.filter((e) => e.kind === "drop");
  const couples = edges.filter((e) => e.kind === "couple");

  // P1+P2 → {F, S}: 1 family group → 1 trunk + 1 bus + 2 drops
  expect(trunks.length).toBe(1);
  expect(buses.length).toBe(1);
  expect(drops.length).toBe(2);
  // P1-P2 partnered with shared kids → 1 couple connector
  expect(couples.length).toBe(1);
});

test("EVERY edge endpoint stitches to a placed card on cousins fixture", () => {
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
    const [x1, y1, x2, y2] = e.points;
    if (e.kind === "trunk") {
      // Vertical from card-bottom-stitched DOWN to busY at the same x.
      // x1 is either a card center (single parent) or the midpoint of
      // two card centers (couple), so we don't require cardCenters.has.
      expect(x1).toBe(x2);
      expect(cardBottomsStitched.has(y1)).toBe(true);
      expect(y2).toBeGreaterThan(y1);
    } else if (e.kind === "drop") {
      // Vertical from busY DOWN to card-top-stitched at the same x.
      expect(x1).toBe(x2);
      expect(cardCenters.has(x1)).toBe(true);
      expect(cardTopsStitched.has(y2)).toBe(true);
      expect(y2).toBeGreaterThan(y1);
    } else if (e.kind === "bus") {
      // Horizontal at busY. y1 === y2.
      expect(y1).toBe(y2);
      expect(x2).toBeGreaterThanOrEqual(x1);
    } else if (e.kind === "couple") {
      expect(cardRightsStitched.has(x1)).toBe(true);
      expect(cardLeftsStitched.has(x2)).toBe(true);
    } else if (e.kind === "cross-gen" || e.kind === "partner-thin") {
      expect(cardCenters.has(x1)).toBe(true);
      expect(cardCenters.has(x2)).toBe(true);
    }
  }
});

test("3-gen: one trunk per family group, one drop per child-with-placed-parents", () => {
  const fx = threeGenPedigree();
  const { edges, positions } = pipeline(fx);
  const trunks = edges.filter((e) => e.kind === "trunk");
  const drops = edges.filter((e) => e.kind === "drop");

  // Group children by parent-set to compute expected trunk + drop count.
  const groupKey = new Map<string, string[]>();
  for (const [childId] of positions) {
    const ps = (fx.indexes.parentsOf.get(childId) ?? [])
      .filter((p) => positions.has(p))
      .slice()
      .sort();
    if (ps.length === 0) continue;
    const key = ps.join("|");
    const arr = groupKey.get(key);
    if (arr) arr.push(childId);
    else groupKey.set(key, [childId]);
  }

  // Expected: 1 trunk per group, 1 drop per child in that group.
  let expectedTrunks = 0;
  let expectedDrops = 0;
  for (const [, children] of groupKey) {
    expectedTrunks += 1;
    expectedDrops += children.length;
  }
  expect(trunks.length).toBe(expectedTrunks);
  expect(drops.length).toBe(expectedDrops);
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

// V6 Step 2: lane-staggering. busY = parentBottom + 60 + lane * 4 where
// lane ∈ [0, 31]. INV-6 (Section 2): the bus y must hit one of the
// 32 reachable lane values exactly — no in-between values, no values
// outside the band. Walk every (trunk, bus) pair: each trunk's start y
// = parentBottom - STITCH, so parentBottom = trunk.points[1] + 1.
// Trunk's end y == bus's y == busY.
const STITCH_PX = 1;
function checkLaneInvariant(edges: ReturnType<typeof routeEdges>): void {
  for (const t of edges) {
    if (t.kind !== "trunk") continue;
    const parentBottom = t.points[1] + STITCH_PX;
    const busY = t.points[3];
    const offsetFromBase = busY - parentBottom - LANE_BASE_OFFSET;
    expect(
      offsetFromBase % LANE_STEP,
      `trunk busY=${busY} not aligned to LANE_STEP=${LANE_STEP} from parentBottom=${parentBottom}`
    ).toBe(0);
    const lane = offsetFromBase / LANE_STEP;
    expect(
      lane,
      `trunk lane=${lane} out of [0, ${LANE_COUNT - 1}]`
    ).toBeGreaterThanOrEqual(0);
    expect(lane).toBeLessThanOrEqual(LANE_COUNT - 1);
  }
}

test("nuclear: bus y lands on a valid lane (INV-6)", () => {
  const { edges } = pipeline(nuclearFamily());
  checkLaneInvariant(edges);
});

test("3-gen: bus y lands on a valid lane (INV-6)", () => {
  const { edges } = pipeline(threeGenPedigree());
  checkLaneInvariant(edges);
});

test("cousins: bus y lands on a valid lane (INV-6)", () => {
  const { edges } = pipeline(cousins());
  checkLaneInvariant(edges);
});

test("deep: bus y lands on a valid lane (INV-6)", () => {
  const { edges } = pipeline(deepPedigree());
  checkLaneInvariant(edges);
});

// V6 Step 2.5: claimLane bumps colliding lane assignments. Constructed
// scenario: 4 buses all want laneRaw=5 with overlapping x-ranges. After
// claimLane, each must occupy a distinct lane (5, 6, 7, 8).
test("claimLane: 4 colliding buses get bumped to distinct lanes", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const parentBottomY = 1000;
  const a = claimLane(5, [100, 500], occupied, parentBottomY);
  const b = claimLane(5, [200, 600], occupied, parentBottomY);
  const c = claimLane(5, [300, 700], occupied, parentBottomY);
  const d = claimLane(5, [400, 800], occupied, parentBottomY);
  expect(a).toBe(5);
  expect(b).toBe(6);
  expect(c).toBe(7);
  expect(d).toBe(8);
});

test("claimLane: non-overlapping x ranges share a lane", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const parentBottomY = 1000;
  const a = claimLane(5, [100, 200], occupied, parentBottomY);
  const b = claimLane(5, [300, 400], occupied, parentBottomY);
  expect(a).toBe(5);
  expect(b).toBe(5); // no overlap → no bump
});

test("claimLane: different parentBottomY values are independent", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const a = claimLane(5, [100, 500], occupied, 1000);
  const b = claimLane(5, [100, 500], occupied, 2000);
  // Different parentBottomY → both get the raw lane
  expect(a).toBe(5);
  expect(b).toBe(5);
});

test("claimLane: 32 fully-overlapping families saturate, return laneRaw on 33rd", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const lanes: number[] = [];
  for (let i = 0; i < 32; i++) {
    lanes.push(claimLane(0, [100, 500], occupied, 1000));
  }
  // First 32 all fit at lanes 0..31 (deterministic bump)
  expect(lanes).toEqual(Array.from({ length: 32 }, (_, i) => i));
  // 33rd: every lane is occupied with overlap → fall back to laneRaw=0
  expect(claimLane(0, [100, 500], occupied, 1000)).toBe(0);
});

// (The eight-families collision test lives in bus-stripe-regression.test.ts
// where positions are synthesized manually — placeV4 only emits one
// family for that fixture because the 8 are mutually disconnected.)
void eightFamiliesOneGen;

test("deep: same-gen families with different parent-keys stagger across lanes (no global midY collapse)", () => {
  // V4's bug: every family at the same gen had busY = (parentBottom +
  // childTop)/2, so all buses sat at one y per gen. V6's lane-raw
  // staggering should produce ≥2 distinct busY values per gen for any
  // gen with ≥4 distinct families. This test verifies the staggering
  // is actually happening, not just that the lane formula is being
  // called.
  const { edges } = pipeline(deepPedigree());
  // Group bus edges by parentBottom (proxy for gen).
  const busesByParentBottom = new Map<number, Set<number>>();
  for (const t of edges) {
    if (t.kind !== "trunk") continue;
    const parentBottom = t.points[1] + STITCH_PX;
    const busY = t.points[3];
    const set = busesByParentBottom.get(parentBottom);
    if (set) set.add(busY);
    else busesByParentBottom.set(parentBottom, new Set([busY]));
  }
  // For any parentBottom with ≥4 families, expect ≥2 distinct busY values.
  // (Stronger statistical claim — chi-square — is in hash.test.ts.)
  let testedGroups = 0;
  for (const [, busYs] of busesByParentBottom) {
    if (busYs.size < 4) continue;
    testedGroups++;
    expect(
      busYs.size,
      `gen at parentBottom should have ≥2 distinct busY but got ${busYs.size}`
    ).toBeGreaterThanOrEqual(2);
  }
  // Sanity: the deep fixture should exercise at least one such group,
  // otherwise the test is vacuous.
  expect(
    testedGroups,
    "deep fixture should produce at least one gen with ≥4 families"
  ).toBeGreaterThanOrEqual(1);
});
