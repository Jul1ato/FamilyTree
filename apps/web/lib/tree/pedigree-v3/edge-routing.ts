import type { TreeIndexes } from "../indexes";
import {
  SLOT,
  roundPx,
  LANE_COUNT,
  LANE_STEP,
  LANE_BASE_OFFSET,
  LONG_BUS_THRESHOLD,
} from "./types";
import { fnv1aHash, parentsKeyOf } from "./hash";

// V6 — Edge routing.
//
// Step 2.5: Lane-staggering with collision resolution. busY for each
// family group sits at parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP,
// where lane is the laneRaw (= fnv1aHash(parentsKeyOf(parents)) %
// LANE_COUNT) BUMPED via `claimLane` if a previously-emitted bus at the
// same parentBottomY occupies the same lane AND overlaps in x. Bumping
// is deterministic (lane+1, modulo LANE_COUNT) — same input always
// yields the same output, no randomness.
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
  // Tight families (busLength ≤ LONG_BUS_THRESHOLD): one trunk + one bus
  // (skipped if zero-length) + one drop per child.
  | "trunk"
  | "bus"
  | "drop"
  // Wide families (busLength > LONG_BUS_THRESHOLD): one asymmetric Bezier
  // per child instead of trunk-and-bus. Spec 1.4.
  | "long-bus-curve"
  // Partner connectors.
  | "couple"
  | "partner-thin"
  | "cross-gen";

export interface RoutedEdge {
  kind: EdgeKind;
  // For straight edges (trunk, bus, drop, couple, partner-thin, cross-gen):
  //   points = [x1, y1, x2, y2].
  // For long-bus-curve:
  //   points = [parentBottomX, parentBottomY-STITCH, childCx, childTop+STITCH].
  //   The renderer derives cp1/cp2 from these endpoints per spec 1.4.
  points: number[];
  // V6 Step 3.5: debug overlay metadata. Populated on `bus` edges only;
  // consumed by debug-v2 page when `?debug=1` is set in the URL.
  meta?: BusMeta;
}

export interface BusMeta {
  lane: number;            // 0..31 (post-claimLane)
  parentsKeyHash: string;  // first 6 hex chars of fnv1aHash(parentsKeyOf(parents))
  busLength: number;       // busRight - busLeft, px
}

const HALF_CARD = SLOT.SLOT_W / 2;
const STITCH = 1;

// V6 production routing entry-point. Step 2.5: lane-staggered busY with
// claimLane collision resolution. The state map is created per
// `routeEdges` call so consecutive layouts don't bleed lane-occupancy
// state into each other.
export function routeEdges(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): RoutedEdge[] {
  // Map<parentBottomY, Map<lane, Array<[busLeft, busRight]>>>.
  // Keying by parentBottomY (not gen) so cross-gen couples whose
  // parentBottomY = max(p1.bottom, p2.bottom) collide-detect correctly
  // against same-y families from a different gen.
  const occupiedByParentBottomY = new Map<
    number,
    Map<number, Array<[number, number]>>
  >();
  const computeBusY: ComputeBusY = (
    parentBottom,
    _childTop,
    parents,
    busLeft,
    busRight
  ) => {
    const hash = fnv1aHash(parentsKeyOf(parents));
    const laneRaw = hash % LANE_COUNT;
    const lane = claimLane(
      laneRaw,
      [busLeft, busRight],
      occupiedByParentBottomY,
      parentBottom
    );
    const busY = roundPx(parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP);
    const meta: BusMeta = {
      lane,
      parentsKeyHash: hash.toString(16).padStart(8, "0").slice(0, 6),
      busLength: busRight - busLeft,
    };
    return { busY, meta };
  };
  return routeEdgesCore(indexes, positions, computeBusY);
}

// Mutates `occupiedByParentBottomY` by claiming a lane for the given
// bus. Starts at `laneRaw` and bumps (lane+1, modulo LANE_COUNT) until
// it finds a lane whose existing buses (at the same parentBottomY) do
// not overlap in x. Returns the claimed lane.
//
// After LANE_COUNT bumps every lane is full at this parentBottomY with
// overlap (extreme density, ≥32 same-y x-overlapping families). Returns
// laneRaw and accepts the visual collision; the cross-family-collision
// lint added in Step 4 will surface it.
//
// Exported for direct unit tests; production callers go through
// `routeEdges`.
export function claimLane(
  laneRaw: number,
  newBusXRange: [number, number],
  occupiedByParentBottomY: Map<number, Map<number, Array<[number, number]>>>,
  parentBottomY: number
): number {
  let occupiedAtLane = occupiedByParentBottomY.get(parentBottomY);
  if (!occupiedAtLane) {
    occupiedAtLane = new Map<number, Array<[number, number]>>();
    occupiedByParentBottomY.set(parentBottomY, occupiedAtLane);
  }

  let lane = laneRaw;
  for (let attempt = 0; attempt < LANE_COUNT; attempt++) {
    const ranges = occupiedAtLane.get(lane) ?? [];
    const overlaps = ranges.some(
      ([l, r]) => !(newBusXRange[1] < l || newBusXRange[0] > r)
    );
    if (!overlaps) {
      const next = occupiedAtLane.get(lane) ?? [];
      next.push(newBusXRange);
      occupiedAtLane.set(lane, next);
      return lane;
    }
    lane = (lane + 1) % LANE_COUNT;
  }
  // Fully saturated at this parentBottomY — accept collision.
  return laneRaw;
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

function midYBus(
  parentBottom: number,
  childTop: number
): { busY: number; meta?: BusMeta } {
  return { busY: roundPx((parentBottom + childTop) / 2) };
}

// Build the SVG path string for a long-bus-curve edge per spec 1.4.
// The curve starts at the parent's bottom-stitched (trunkX, parentBottomY-STITCH)
// and ends at the child's top-stitched (childCx, childTopY+STITCH).
// Control points are asymmetric: cp1 at 70% of the dy at trunkX; cp2 at
// 85% of the dy at childCx. This pushes the horizontal swing near the
// child end, away from midY, avoiding the V5 stripe failure mode.
//
// Step 6 will consume this from the debug page renderer.
export function longBusCurvePath(
  trunkX: number,
  startY: number,
  childCx: number,
  endY: number
): string {
  // startY = parentBottomY - STITCH; endY = childTopY + STITCH.
  // Recover parentBottom and childTop:
  const parentBottom = startY + STITCH;
  const childTop = endY - STITCH;
  const dy = childTop - parentBottom;
  const cp1y = roundPx(parentBottom + dy * 0.7);
  const cp2y = roundPx(parentBottom + dy * 0.85);
  return `M${trunkX} ${startY} C${trunkX} ${cp1y} ${childCx} ${cp2y} ${childCx} ${endY}`;
}

type ComputeBusY = (
  parentBottom: number,
  childTop: number,
  parents: string[],
  busLeft: number,
  busRight: number
) => { busY: number; meta?: BusMeta };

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
    // Per-family x-jitter to prevent two unrelated families' verticals
    // from coinciding at the same x. With cards on a uniform 260-stride
    // grid, couple midpoints can land on adjacent cards' centers — for
    // example: family A's trunk at x = couple-midpoint coincides with
    // family B's drop at x = single-child's card-center. The two
    // verticals overlap in y, visually merging into one continuous
    // line. A 0-7 px jitter on the trunk x (derived deterministically
    // from the family's parents-key hash) offsets the trunk away from
    // any drop's exact x, keeping each family's vertical visually
    // distinct. Drops must stay at the child's true cx so they
    // connect to the card border.
    const familyHashForJitter = fnv1aHash(parentsKeyOf(parents));
    // 5-bit per-family x-jitter (0..31 px). Applied ONLY to drops/childCenters
    // so the trunk stays at the exact couple-midpoint (visually symmetric
    // with the couple connector). Drops still land within the child's
    // card body (jitter < CARD_W/2 - STITCH = 104), just slightly
    // off-center. This prevents the 260-stride coincidence where one
    // family's trunk and another family's drop landed at exactly the
    // same x and overlapped vertically.
    const dropJitter = (familyHashForJitter >> 8) & 0x1f;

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
    // Apply the family's drop-jitter to every child cx so this family's
    // drops land at offset x's that don't coincide with another family's
    // trunk midpoint. Trunk remains at the exact couple midpoint.
    let minChildY = Infinity;
    const childCenters: number[] = [];
    for (const cid of children) {
      const cp = positions.get(cid)!;
      const cx = roundPx(cp.x + HALF_CARD + dropJitter);
      childCenters.push(cx);
      if (cp.y < minChildY) minChildY = cp.y;
    }
    const childTopY = roundPx(minChildY);

    const busLeft = Math.min(trunkX, ...childCenters);
    const busRight = Math.max(trunkX, ...childCenters);
    const busLength = busRight - busLeft;

    if (busLength > LONG_BUS_THRESHOLD) {
      // Wide family: emit one asymmetric Bezier per child instead of
      // trunk + bus + drops. Spec 1.4. The horizontal portion of each
      // curve sits near the child end (cp1 at 70%, cp2 at 85% down)
      // so curves don't pile up into a horizontal stripe near midY.
      // No trunk/bus emitted for this family — INV-8 requires children
      // to terminate in EITHER drops OR long-bus-curves, never both.
      const startY = parentBottomY - STITCH;
      const endY = childTopY + STITCH;
      for (const cx of childCenters) {
        edges.push({
          kind: "long-bus-curve",
          points: [trunkX, startY, cx, endY],
        });
      }
      continue;
    }

    const { busY, meta } = computeBusY(
      parentBottomY,
      childTopY,
      parents,
      busLeft,
      busRight
    );

    edges.push({
      kind: "trunk",
      points: [trunkX, parentBottomY - STITCH, trunkX, busY],
    });

    // Skip zero-length bus (single child centered under trunk).
    if (busRight > busLeft) {
      edges.push({
        kind: "bus",
        points: [busLeft, busY, busRight, busY],
        meta,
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
        // Card occupies [slotX + slotPad, slotX + slotPad + CARD_W].
        // The couple connector spans the GAP between visible card edges,
        // stitching 1 px into each card's inner edge.
        const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
        const innerLeft = left.x + slotPad + SLOT.CARD_W - STITCH;
        const innerRight = right.x + slotPad + STITCH;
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
