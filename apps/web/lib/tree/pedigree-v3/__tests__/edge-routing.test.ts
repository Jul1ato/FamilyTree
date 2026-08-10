import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV4 } from "../placement-v4";
import { routeEdges, claimLane, longBusCurvePath } from "../edge-routing";
import {
  SLOT,
  LANE_COUNT,
  LANE_STEP,
  LANE_BASE_OFFSET,
  LONG_BUS_THRESHOLD,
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
  // Couple connector reaches the visible CARD edges (not slot edges) —
  // SLOT_W and CARD_W differ by `slotPad` on each side.
  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  for (const [, pos] of positions) {
    cardCenters.add(pos.x + HALF);
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardTopsStitched.add(pos.y + STITCH);
    cardLeftsStitched.add(pos.x + slotPad + STITCH);
    cardRightsStitched.add(pos.x + slotPad + SLOT.CARD_W - STITCH);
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
      // x1 lands within SOME card's body (not strictly at center, since
      // edge-routing applies a per-family x-jitter to break vertical
      // coincidences between trunks and drops of unrelated families).
      expect(x1).toBe(x2);
      const insideCard = [...cardCenters].some(
        (cx) =>
          x1 >= cx - SLOT.CARD_W / 2 + STITCH &&
          x1 <= cx + SLOT.CARD_W / 2 - STITCH
      );
      expect(insideCard).toBe(true);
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

test("claimLane: LANE_COUNT fully-overlapping families saturate, return laneRaw on next call", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const lanes: number[] = [];
  for (let i = 0; i < LANE_COUNT; i++) {
    lanes.push(claimLane(0, [100, 500], occupied, 1000));
  }
  // First LANE_COUNT all fit at lanes 0..LANE_COUNT-1 (deterministic bump)
  expect(lanes).toEqual(Array.from({ length: LANE_COUNT }, (_, i) => i));
  // (LANE_COUNT+1)th: every lane is occupied with overlap → fall back to laneRaw=0
  expect(claimLane(0, [100, 500], occupied, 1000)).toBe(0);
});

// (The eight-families collision test lives in bus-stripe-regression.test.ts
// where positions are synthesized manually — placeV4 only emits one
// family for that fixture because the 8 are mutually disconnected.)
void eightFamiliesOneGen;

// V6 Step 3: long-bus curve fallback. busLength > LONG_BUS_THRESHOLD
// (= 360 px) → emit one asymmetric Bezier per child instead of trunk +
// bus + drops. Tested with synthetic positions because no fixture
// reliably produces a wide bus through placeV4.
function syntheticIndexes(parentIds: string[], childIds: string[]): {
  indexes: TreeIndexes;
  positions: Map<string, { x: number; y: number }>;
} {
  // Build a TreeIndexes shape with one family: parents → children.
  const personById = new Map<string, never>();
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  for (const id of [...parentIds, ...childIds]) {
    personById.set(id, {} as never);
  }
  for (const cid of childIds) {
    parentsOf.set(cid, parentIds.slice());
  }
  for (const pid of parentIds) {
    childrenOf.set(pid, childIds.slice());
  }
  if (parentIds.length === 2) {
    partnersOf.set(parentIds[0], [parentIds[1]]);
    partnersOf.set(parentIds[1], [parentIds[0]]);
  }
  const indexes = {
    personById,
    parentsOf,
    childrenOf,
    partnersOf,
    partnerMarriage: new Map(),
  } as unknown as TreeIndexes;
  return { indexes, positions: new Map() };
}

test("Step 3: tight family (busLength ≤ 360) emits trunk+bus+drops, no long-bus-curves", () => {
  const { indexes, positions } = syntheticIndexes(["P"], ["C0", "C1", "C2"]);
  // 3 kids tight: kid centers at 0, 270, 540 → bus span = 540 (over threshold)
  // Make them tighter: centers at 0, 100, 200 → bus span = 200 (under threshold)
  positions.set("P", { x: 0, y: 0 });
  positions.set("C0", { x: -120, y: SLOT.ROW_H }); // center=0
  positions.set("C1", { x: -20, y: SLOT.ROW_H }); // center=100
  positions.set("C2", { x: 80, y: SLOT.ROW_H }); // center=200
  const edges = routeEdges(indexes, positions);
  const trunks = edges.filter((e) => e.kind === "trunk");
  const buses = edges.filter((e) => e.kind === "bus");
  const drops = edges.filter((e) => e.kind === "drop");
  const curves = edges.filter((e) => e.kind === "long-bus-curve");
  expect(trunks.length).toBe(1);
  expect(buses.length).toBe(1);
  expect(drops.length).toBe(3);
  expect(curves.length).toBe(0);
});

// LONG_BUS_THRESHOLD is now Infinity (we always emit trunk-and-bus to match
// the framework's visual). The two threshold-boundary tests that previously
// asserted curve emission at busLength > 360 are no longer applicable.
// Kept as `.skip` for historical context — re-enable if curve fallback
// is ever resurrected.
test.skip("Step 3: wide family (busLength > 360) emits per-child curves, no trunk/bus/drops", () => { /* disabled with LONG_BUS_THRESHOLD=Infinity */ });
test.skip("Step 3: long-bus-curve threshold is exactly LONG_BUS_THRESHOLD (360)", () => { /* disabled with LONG_BUS_THRESHOLD=Infinity */ });

test("Step 3: longBusCurvePath produces valid SVG with M and C tokens", () => {
  // Spec 1.4: cp1 at trunkX, parentBottom + dy*0.7; cp2 at childCx, parentBottom + dy*0.85.
  // start = (trunkX, parentBottom-STITCH); end = (childCx, childTop+STITCH).
  // For trunkX=100, parentBottom=70, childCx=500, childTop=400:
  //   start = (100, 69); end = (500, 401); dy = 330
  //   cp1y = round(70 + 330*0.7) = round(301) = 301
  //   cp2y = round(70 + 330*0.85) = round(350.5) = 351
  const path = longBusCurvePath(100, 69, 500, 401);
  expect(path).toBe("M100 69 C100 301 500 351 500 401");
  expect(path.startsWith("M")).toBe(true);
  expect(path.includes(" C")).toBe(true);
});

void LONG_BUS_THRESHOLD; // re-exported in spec; consumed by routing internally

// (The "deep stagger" test was redundant with INV-6 + bus-stripe-regression
// once Step 3's curve fallback shipped — many of deep's family groups now
// route as long-bus-curves rather than buses, so a count-trunks-by-gen
// assertion is not the right shape. Lane-staggering correctness is now
// covered by the INV-6 lane-band tests above and the bus-stripe regression
// test in bus-stripe-regression.test.ts.)

// V6 drop-bend (line-symmetry fix). Two single-parent families arranged in a
// cross pattern share verticals at slot centers x=130 and x=650. After lane
// claiming (different lanes for different parents-key hashes), exactly one
// pair has overlapping y-range. The collision detector flags the drop side
// of that pair, and pass-3 emits it as a `drop-bend` polyline instead of a
// straight `drop`. Trunks are unchanged. Plan reference:
// .claude/plans/okay-so-i-went-woolly-pascal.md
test("colliding drop becomes drop-bend; trunk stays straight", () => {
  // Two single-parent families forming a cross at gen 0 → gen 1:
  //   Family A: P_A (slot 0, gen 0) → C_A (slot 2, gen 1)
  //   Family B: P_B (slot 2, gen 0) → C_B (slot 0, gen 1)
  // Both families have a vertical at x=130 (one trunk, one drop) AND at
  // x=650 (one drop, one trunk). One of these x's overlaps in y after
  // lane assignment.
  const indexes: TreeIndexes = {
    personById: new Map(),
    parentsOf: new Map([
      ["C_A", ["P_A"]],
      ["C_B", ["P_B"]],
    ]),
    childrenOf: new Map([
      ["P_A", ["C_A"]],
      ["P_B", ["C_B"]],
    ]),
    partnersOf: new Map(),
    partnerMarriage: new Map(),
  };
  const positions = new Map<string, { x: number; y: number }>();
  positions.set("P_A", { x: 0, y: 0 });
  positions.set("P_B", { x: 2 * SLOT.SLOT_W, y: 0 });
  positions.set("C_A", { x: 2 * SLOT.SLOT_W, y: SLOT.ROW_H });
  positions.set("C_B", { x: 0, y: SLOT.ROW_H });

  const edges = routeEdges(indexes, positions);

  const dropBends = edges.filter((e) => e.kind === "drop-bend");
  expect(dropBends.length).toBeGreaterThanOrEqual(1);

  for (const db of dropBends) {
    // 5 vertices, 4 segments → 10 coords.
    expect(db.points.length).toBe(10);
    // Terminal vertex must land at one of the child centers, top-stitched.
    const lastX = db.points[8];
    const lastY = db.points[9];
    expect([HALF, 2 * SLOT.SLOT_W + HALF]).toContain(lastX);
    expect(lastY).toBe(SLOT.ROW_H + STITCH);
    // Bottom segment must be vertical at child center.
    expect(db.points[6]).toBe(lastX); // 4th vertex x === child center
    expect(db.points[8]).toBe(lastX); // 5th vertex x === child center
    // First vertex is at child center on the bus.
    expect(db.points[0]).toBe(lastX);
  }

  // Trunks must remain straight (4 coords) at slot centers (single parents).
  const trunks = edges.filter((e) => e.kind === "trunk");
  for (const t of trunks) {
    expect(t.points.length).toBe(4);
    expect([HALF, 2 * SLOT.SLOT_W + HALF]).toContain(t.points[0]);
    expect(t.points[0]).toBe(t.points[2]); // vertical
  }
});

test("non-colliding drops stay straight (no L-bend)", () => {
  // Single nuclear family — no other family to collide with. Drops must
  // be straight `drop` edges at exact child centers.
  const fx = nuclearFamily();
  const { edges } = pipeline(fx);
  expect(edges.filter((e) => e.kind === "drop-bend").length).toBe(0);
  for (const drop of edges.filter((e) => e.kind === "drop")) {
    expect(drop.points.length).toBe(4);
    expect(drop.points[0]).toBe(drop.points[2]); // vertical, on-center
  }
});

// ── trunk-riser (Change A — Opa Tjeerd's email) ────────────────────
// Closes the 34px gap between a couple's marriage line (card mid-
// height) and their own trunk (card-bottom - STITCH), so each family's
// children visibly hang off THEIR OWN parents' marriage line.

function nuclearIndexes(): TreeIndexes {
  return {
    personById: new Map(),
    parentsOf: new Map([["C", ["PA", "PB"]]]),
    childrenOf: new Map([
      ["PA", ["C"]],
      ["PB", ["C"]],
    ]),
    partnersOf: new Map([
      ["PA", ["PB"]],
      ["PB", ["PA"]],
    ]),
    partnerMarriage: new Map(),
  };
}

test("trunk-riser: adjacent same-row partnered couple sharing a child gets a riser", () => {
  const indexes = nuclearIndexes();
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["PB", { x: SLOT.SLOT_W, y: 0 }],
    ["C", { x: 0, y: SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  const trunk = edges.find((e) => e.kind === "trunk")!;
  const riser = edges.find((e) => e.kind === "trunk-riser");
  expect(riser).toBeDefined();
  expect(riser!.familyKey).toBe(trunk.familyKey);
  // Continuity: riser's bottom endpoint IS the trunk's top endpoint.
  expect(riser!.points[2]).toBe(trunk.points[0]);
  expect(riser!.points[3]).toBe(trunk.points[1]);
  // Vertical, and its top sits at card mid-height (couple line y).
  expect(riser!.points[0]).toBe(riser!.points[2]);
  expect(riser!.points[1]).toBe(0 + SLOT.CARD_H / 2);
});

test("trunk-riser: single-parent family never gets a riser", () => {
  const indexes: TreeIndexes = {
    personById: new Map(),
    parentsOf: new Map([["C", ["PA"]]]),
    childrenOf: new Map([["PA", ["C"]]]),
    partnersOf: new Map(),
    partnerMarriage: new Map(),
  };
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["C", { x: 0, y: SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  expect(edges.filter((e) => e.kind === "trunk-riser").length).toBe(0);
});

test("trunk-riser: non-adjacent couple (a card's-width gap between them) never gets a riser", () => {
  const indexes = nuclearIndexes();
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["PB", { x: 2 * SLOT.SLOT_W, y: 0 }], // one empty slot between them
    ["C", { x: 0, y: SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  expect(edges.filter((e) => e.kind === "trunk-riser").length).toBe(0);
  // Sanity: this IS a 2-parent family (not silently re-routed to 1) —
  // otherwise the assertion above would be vacuous.
  expect(edges.filter((e) => e.kind === "trunk").length).toBe(1);
});

test("trunk-riser: co-parents who share a child but have no recorded partner relation never get a riser", () => {
  // The couple-edge loop only iterates indexes.partnersOf — two people
  // can share a placed child (parentsOf) without being partnersOf each
  // other (e.g. an affair, or simply unrecorded). No couple line means
  // no riser: sprouting a vertical off a line that doesn't exist would
  // be worse than the gap it's meant to fix.
  const indexes: TreeIndexes = {
    personById: new Map(),
    parentsOf: new Map([["C", ["PA", "PB"]]]),
    childrenOf: new Map([
      ["PA", ["C"]],
      ["PB", ["C"]],
    ]),
    partnersOf: new Map(), // deliberately empty
    partnerMarriage: new Map(),
  };
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["PB", { x: SLOT.SLOT_W, y: 0 }],
    ["C", { x: 0, y: SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  expect(edges.filter((e) => e.kind === "trunk-riser").length).toBe(0);
  // Sanity: no couple line is drawn either (same root cause).
  expect(edges.filter((e) => e.kind === "couple").length).toBe(0);
});

test("trunk-riser: cross-gen parents (different row) never get a riser", () => {
  const indexes = nuclearIndexes();
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["PB", { x: SLOT.SLOT_W, y: SLOT.ROW_H }], // one row lower
    ["C", { x: 0, y: 2 * SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  expect(edges.filter((e) => e.kind === "trunk-riser").length).toBe(0);
});

test("trunk-riser: an ended (divorced) marriage still gets a riser — geometry is untouched by `ended`", () => {
  const indexes = nuclearIndexes();
  indexes.partnerMarriage.set("PA|PB", {
    date: "1990-01-01",
    place: null,
    isEnded: true,
    endDate: "2000-01-01",
    endPlace: null,
    relationshipType: "married",
    isLivesWithKind: false,
  });
  const positions = new Map<string, { x: number; y: number }>([
    ["PA", { x: 0, y: 0 }],
    ["PB", { x: SLOT.SLOT_W, y: 0 }],
    ["C", { x: 0, y: SLOT.ROW_H }],
  ]);
  const edges = routeEdges(indexes, positions);
  expect(edges.filter((e) => e.kind === "trunk-riser").length).toBe(1);
  const couple = edges.find((e) => e.kind === "couple");
  expect(couple?.ended).toBe(true);
});

// ── claimLane parent-separation (Change B) ─────────────────────────
test("claimLane: two families sharing a parent are pushed ≥2 lanes apart even without x-overlap", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const lanesByParent = new Map<string, number[]>();
  const parentBottomY = 1000;
  // Non-overlapping x ranges — the OLD x-overlap-only rule would let
  // both land on laneRaw=5. Change B must still separate them because
  // they share parent "Peter".
  const a = claimLane(5, [0, 100], occupied, parentBottomY, ["Peter", "Meta"], lanesByParent);
  const b = claimLane(5, [500, 600], occupied, parentBottomY, ["Peter", "Liesbet"], lanesByParent);
  expect(a).toBe(5);
  expect(Math.abs(b - a)).toBeGreaterThanOrEqual(2);
});

test("claimLane: families with no parents in common may still share a lane (constraint is per-shared-parent)", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const lanesByParent = new Map<string, number[]>();
  const parentBottomY = 1000;
  const a = claimLane(5, [0, 100], occupied, parentBottomY, ["Alice", "Bob"], lanesByParent);
  const b = claimLane(5, [500, 600], occupied, parentBottomY, ["Carol", "Dave"], lanesByParent);
  expect(a).toBe(5);
  expect(b).toBe(5); // no shared parent, no x-overlap → unaffected
});

test("claimLane: parents/lanesByParent default to a vacuous constraint (back-compat)", () => {
  const occupied = new Map<number, Map<number, Array<[number, number]>>>();
  const a = claimLane(5, [0, 100], occupied, 1000);
  const b = claimLane(5, [500, 600], occupied, 1000);
  expect(a).toBe(5);
  expect(b).toBe(5);
});
