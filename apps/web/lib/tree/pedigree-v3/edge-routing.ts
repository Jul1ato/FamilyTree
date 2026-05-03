import type { TreeIndexes } from "../indexes";
import {
  SLOT,
  roundPx,
  LANE_COUNT,
  LANE_STEP,
  LANE_BASE_OFFSET,
} from "./types";
import { fnv1aHash, parentsKeyOf } from "./hash";

// V6 — Edge routing.
//
// Step 2: Lane-staggering active in routeEdges. busY for each family
// group sits at parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP, where
// lane = fnv1aHash(parentsKeyOf(parents)) % LANE_COUNT. This is the
// LANE-RAW formula — no collision resolution yet, so two families that
// hash to the same lane AND overlap in x will still produce visually
// merged buses. Step 2.5 wires `claimLane` to bump those collisions.
//
// `routeEdgesV4Reference` retains the original V4 midY formula so the
// bus-stripe regression test (Section 4.1a) can use it as a control
// proving the fixture exercises the bug.
//
// Per family group (parents-set → children-set), emit:
//   • trunk: vertical from couple-midpoint (or single parent) to busY
//   • bus:   horizontal at busY, spanning trunkX and all child centers
//   • drop:  vertical from busY down to each child's top
//
// Step 3 adds a long-bus curve fallback for families wider than
// LONG_BUS_THRESHOLD.
//
// Plus partner connectors (V4 unchanged):
//   • COUPLE        — partners with shared kids; horizontal between inner edges
//   • PARTNER-THIN  — partners without shared kids; faint dashed
//   • CROSS-GEN     — partners in different gens; diagonal
// Long-distance partner edges (>2*SLOT_W or >1.5*ROW_H) are skipped.

export type EdgeKind =
  | "trunk"
  | "bus"
  | "drop"
  | "couple"
  | "partner-thin"
  | "cross-gen";

export interface RoutedEdge {
  kind: EdgeKind;
  // Straight edges: [x1, y1, x2, y2]
  points: number[];
}

const HALF_CARD = SLOT.SLOT_W / 2;
const STITCH = 1;

// V6 production routing entry-point. Step 2: lane-raw busY (no collision
// resolution yet). Step 2.5 wires claimLane to bump x-overlapping buses
// to a free lane.
export function routeEdges(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): RoutedEdge[] {
  return routeEdgesCore(indexes, positions, laneRawBus);
}

// V4 reference routing — preserved verbatim for the bus-stripe regression
// test (Section 4.1a). busY is always midY, never lane-staggered. This
// is what produces the visible bus-stripe bug on dense same-gen rows;
// the regression test relies on it as a control to prove the fixture
// reproduces the bug.
export function routeEdgesV4Reference(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): RoutedEdge[] {
  return routeEdgesCore(indexes, positions, midYBus);
}

function midYBus(parentBottom: number, childTop: number): number {
  return roundPx((parentBottom + childTop) / 2);
}

// V6 Step 2: lane-raw busY (Section 1.2). Same lane for the same
// parents-key across re-renders. NO collision resolution — Step 2.5
// adds claimLane to bump x-overlapping buses out of each other's lane.
function laneRawBus(
  parentBottom: number,
  _childTop: number,
  parents: string[]
): number {
  const lane = fnv1aHash(parentsKeyOf(parents)) % LANE_COUNT;
  return roundPx(parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP);
}

type ComputeBusY = (
  parentBottom: number,
  childTop: number,
  parents: string[],
  busLeft: number,
  busRight: number
) => number;

function routeEdgesCore(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>,
  computeBusY: ComputeBusY
): RoutedEdge[] {
  const edges: RoutedEdge[] = [];

  // Group children by parent-set so each family is one trunk-and-bus.
  const byParents = new Map<string, { parents: string[]; children: string[] }>();
  for (const [childId] of positions) {
    const parentsAll = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (parentsAll.length === 0) continue;
    // Cap at 2 parents alphabetically (Section 3.1: 3+ parents = data error).
    const parents =
      parentsAll.length > 2
        ? parentsAll.slice().sort().slice(0, 2)
        : parentsAll.slice().sort();
    const key = parents.join("|");
    let group = byParents.get(key);
    if (!group) {
      group = { parents, children: [] };
      byParents.set(key, group);
    }
    group.children.push(childId);
  }

  for (const { parents, children } of byParents.values()) {
    let trunkX: number;
    let parentBottomY: number;
    if (parents.length === 1) {
      const p = positions.get(parents[0])!;
      trunkX = roundPx(p.x + HALF_CARD);
      parentBottomY = roundPx(p.y + SLOT.CARD_H);
    } else {
      // 2 parents (already capped). Section 1.4a: trunkX = midpoint of
      // the two card centers; parentBottomY = lower partner's bottom
      // (cross-gen-safe).
      const p1 = positions.get(parents[0])!;
      const p2 = positions.get(parents[1])!;
      trunkX = roundPx((p1.x + HALF_CARD + p2.x + HALF_CARD) / 2);
      parentBottomY = roundPx(Math.max(p1.y + SLOT.CARD_H, p2.y + SLOT.CARD_H));
    }

    // Children at one gen → all share y; defensively use min for safety.
    let minChildY = Infinity;
    const childCenters: number[] = [];
    for (const cid of children) {
      const cp = positions.get(cid)!;
      const cx = roundPx(cp.x + HALF_CARD);
      childCenters.push(cx);
      if (cp.y < minChildY) minChildY = cp.y;
    }
    const childTopY = roundPx(minChildY);

    const busLeft = Math.min(trunkX, ...childCenters);
    const busRight = Math.max(trunkX, ...childCenters);
    const busY = computeBusY(parentBottomY, childTopY, parents, busLeft, busRight);

    edges.push({
      kind: "trunk",
      points: [trunkX, parentBottomY - STITCH, trunkX, busY],
    });

    // Skip zero-length bus (single child centered under trunk).
    if (busRight > busLeft) {
      edges.push({
        kind: "bus",
        points: [busLeft, busY, busRight, busY],
      });
    }

    for (const cx of childCenters) {
      edges.push({
        kind: "drop",
        points: [cx, busY, cx, childTopY + STITCH],
      });
    }
  }

  // ── Partner edges (couple / partner-thin / cross-gen) ──────────
  const sharedKidPair = new Set<string>();
  for (const [childId] of positions) {
    const ps = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (ps.length !== 2) continue;
    const [a, b] = ps.slice().sort();
    sharedKidPair.add(`${a}|${b}`);
  }

  const seenPair = new Set<string>();
  for (const [a, partners] of indexes.partnersOf) {
    if (!positions.has(a)) continue;
    for (const b of partners) {
      if (!positions.has(b)) continue;
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seenPair.has(k)) continue;
      seenPair.add(k);
      const ap = positions.get(a)!;
      const bp = positions.get(b)!;
      const sameGen = ap.y === bp.y;
      const ax = roundPx(ap.x + HALF_CARD);
      const ay = roundPx(ap.y + SLOT.CARD_H / 2);
      const bx = roundPx(bp.x + HALF_CARD);
      const by = roundPx(bp.y + SLOT.CARD_H / 2);

      const dx = Math.abs(ax - bx);
      const dy = Math.abs(ay - by);
      const longDistance =
        dx > SLOT.SLOT_W * 2 || dy > SLOT.ROW_H * 1.5;

      if (!sameGen) {
        if (longDistance) continue;
        edges.push({ kind: "cross-gen", points: [ax, ay, bx, by] });
      } else if (sharedKidPair.has(k)) {
        const [left, right] = ax < bx ? [ap, bp] : [bp, ap];
        const innerLeft = left.x + SLOT.SLOT_W - STITCH;
        const innerRight = right.x + STITCH;
        edges.push({
          kind: "couple",
          points: [innerLeft, ay, innerRight, ay],
        });
      } else {
        if (longDistance) continue;
        edges.push({ kind: "partner-thin", points: [ax, ay, bx, by] });
      }
    }
  }

  return edges;
}
