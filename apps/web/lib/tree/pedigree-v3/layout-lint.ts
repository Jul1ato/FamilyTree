import { SLOT } from "./types";
import type { RoutedEdge } from "./edge-routing";

// Layout lint — validates a placed layout for correctness invariants
// that the visual depends on. Reports broken edges, overlapping cards,
// and out-of-row y values. Run from the debug page so we can see
// empirically whether "lines not connected" is a real bug or a
// visual artifact of zoom.

export interface LintReport {
  brokenEdges: Array<{ kind: string; reason: string; points: number[] }>;
  overlappingCards: Array<{ a: string; b: string; y: number }>;
  // V6 Step 4: any pair of `bus` edges that sit at the same y AND overlap
  // in x. Visually they merge into one continuous horizontal line — the
  // S7/S8 bug. Should be empty post claimLane; if not, a gen has ≥32
  // x-overlapping families saturating the lane band per spec Section 1.2.
  crossFamilyBusCollisions: Array<{
    y: number;
    aRange: [number, number];
    bRange: [number, number];
  }>;
  totalEdges: number;
  totalCards: number;
}

const HALF_CARD = SLOT.SLOT_W / 2;
const TOLERANCE = 0; // px — after integer-rounding pass, no slack
const STITCH = 1;
// Cap on reported cross-family bus collisions. See the scan below for
// why an uncapped report is both useless and quadratic.
const MAX_BUS_COLLISION_REPORTS = 2000;

export function lintLayout(
  positions: Map<string, { x: number; y: number }>,
  edges: RoutedEdge[]
): LintReport {
  // Build sets of valid coords per card. Drop endpoints land at
  // cardTop + STITCH; trunk starts at cardBottom - STITCH.
  const cardTopsStitched = new Set<number>();
  const cardBottomsStitched = new Set<number>();
  const cardCenters = new Set<number>();
  // Card mid-height y — exactly where a `couple` edge is drawn (see
  // `ay` in edge-routing.ts's partner-edges pass). A `trunk-riser`'s
  // top endpoint must land here: INV-3b.
  const cardMidYs = new Set<number>();
  const byY = new Map<number, Array<{ id: string; x: number }>>();
  for (const [id, pos] of positions) {
    cardTopsStitched.add(pos.y + STITCH);
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardCenters.add(pos.x + HALF_CARD);
    cardMidYs.add(pos.y + SLOT.CARD_H / 2);
    const arr = byY.get(pos.y);
    if (arr) arr.push({ id, x: pos.x });
    else byY.set(pos.y, [{ id, x: pos.x }]);
  }

  // TOLERANCE is 0, so membership is exact — Set.has instead of a
  // linear scan (which was O(cards) per check and dominated lint time
  // on 13k-person layouts). The non-finite guard preserves the old
  // scan's semantics exactly: |NaN - v| and |Inf - Inf| are NaN, never
  // <= 0, so the scan treated NaN AND Infinity probes as absent even
  // when the set contains them — Set.has alone would say present.
  const has = (set: Set<number>, v: number) =>
    Number.isFinite(v) ? set.has(v) : false;

  const brokenEdges: LintReport["brokenEdges"] = [];

  for (const edge of edges) {
    const p = edge.points;
    if (p.length < 4) continue;
    const [x1, y1, x2, y2] = p;

    if (edge.kind === "trunk") {
      // INV-3: trunk start = (someCardCenterX-or-couple-midX, card-bottom-stitched).
      // We don't constrain x to cardCenters because couples produce a midpoint x.
      if (!has(cardBottomsStitched, y1)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `trunk start y=${y1} is not (card-bottom - ${STITCH})`,
          points: p,
        });
      }
      if (x1 !== x2) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `trunk is not vertical (x1=${x1}, x2=${x2})`,
          points: p,
        });
      }
    } else if (edge.kind === "trunk-riser") {
      // INV-3b: riser top = a couple line's y (card mid-height); riser
      // bottom = exactly the trunk's own start y (card-bottom-stitched),
      // so the two segments read as one continuous line.
      if (!has(cardMidYs, y1)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `trunk-riser start y=${y1} is not a card mid-y`,
          points: p,
        });
      }
      if (!has(cardBottomsStitched, y2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `trunk-riser end y=${y2} is not (card-bottom - ${STITCH})`,
          points: p,
        });
      }
      if (x1 !== x2) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `trunk-riser is not vertical (x1=${x1}, x2=${x2})`,
          points: p,
        });
      }
    } else if (edge.kind === "drop") {
      // INV-4: drop end x must be exactly a card center, end y at
      // card-top-stitched, and the segment is vertical. With the
      // surgical drop-bend (see edge-routing.ts), only colliding drops
      // detour off-center — those are emitted as `drop-bend`, not
      // `drop`. Plain `drop` segments are always perfectly straight
      // and centered.
      if (!has(cardCenters, x2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `drop end x=${x2} is not a card center`,
          points: p,
        });
      }
      if (!has(cardTopsStitched, y2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `drop end y=${y2} is not (card-top + ${STITCH})`,
          points: p,
        });
      }
      if (x1 !== x2) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `drop is not vertical (x1=${x1}, x2=${x2})`,
          points: p,
        });
      }
    } else if (edge.kind === "drop-bend") {
      // INV-4-bend: a drop-bend has 5 vertices (10 coords) describing a
      // 4-segment polyline. The TERMINAL vertex must land at the
      // child's exact card center, exactly at card-top-stitched. The
      // intermediate vertices are excused — that's the whole point of
      // the L-bend.
      if (p.length !== 10) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `drop-bend must have 10 coords (5 vertices); got ${p.length}`,
          points: p,
        });
      } else {
        const lastX = p[8];
        const lastY = p[9];
        if (!has(cardCenters, lastX)) {
          brokenEdges.push({
            kind: edge.kind,
            reason: `drop-bend terminal x=${lastX} is not a card center`,
            points: p,
          });
        }
        if (!has(cardTopsStitched, lastY)) {
          brokenEdges.push({
            kind: edge.kind,
            reason: `drop-bend terminal y=${lastY} is not (card-top + ${STITCH})`,
            points: p,
          });
        }
      }
    } else if (edge.kind === "bus") {
      // INV-5: bus is horizontal.
      if (y1 !== y2) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `bus is not horizontal (y1=${y1}, y2=${y2})`,
          points: p,
        });
      }
    } else if (edge.kind === "long-bus-curve") {
      // INV-7: start = parent-bottom-stitched, end = child-top-stitched.
      if (!has(cardBottomsStitched, y1)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `long-bus-curve start y=${y1} is not (card-bottom - ${STITCH})`,
          points: p,
        });
      }
      if (!has(cardCenters, x2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `long-bus-curve end x=${x2} is not a card center`,
          points: p,
        });
      }
      if (!has(cardTopsStitched, y2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `long-bus-curve end y=${y2} is not (card-top + ${STITCH})`,
          points: p,
        });
      }
    } else if (edge.kind === "couple") {
      // Endpoints should be card-edge xs at same y.
    } else if (edge.kind === "cross-gen" || edge.kind === "partner-thin") {
      if (!has(cardCenters, x1)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `start x=${x1} is not a card center`,
          points: p,
        });
      }
      if (!has(cardCenters, x2)) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `end x=${x2} is not a card center`,
          points: p,
        });
      }
    }

    // INV-10: no NaN/Infinity in any coord.
    for (let k = 0; k < p.length; k++) {
      if (!Number.isFinite(p[k])) {
        brokenEdges.push({
          kind: edge.kind,
          reason: `coord index ${k} is not finite (${p[k]})`,
          points: p,
        });
      }
    }
  }

  // INV-8: every placed child with at least one placed parent must
  // terminate in EITHER exactly one drop OR ≥1 long-bus-curve, never
  // both, never neither. Terminal endpoints are bucketed once by
  // (x, y) — the per-child scan over all edges was O(children × edges)
  // and dominated lint time on 13k-person layouts.
  const terminals = new Map<string, { drops: number; curves: number }>();
  for (const edge of edges) {
    if (
      edge.kind !== "drop" &&
      edge.kind !== "drop-bend" &&
      edge.kind !== "long-bus-curve"
    )
      continue;
    // For drop-bend the terminal endpoint is the LAST vertex (coords
    // 8,9 of the 10-coord polyline). For drop and long-bus-curve it's
    // the second pair (coords 2,3).
    const endX = edge.kind === "drop-bend" ? edge.points[8] : edge.points[2];
    const endY = edge.kind === "drop-bend" ? edge.points[9] : edge.points[3];
    // NaN endpoints could never match a child under the old strict ===
    // comparison (NaN === NaN is false), but their string keys WOULD
    // match — keep them out of the buckets. (±Infinity compared equal
    // under === and still does as a string key, so it stays.)
    if (Number.isNaN(endX) || Number.isNaN(endY)) continue;
    const key = `${endX}|${endY}`;
    let t = terminals.get(key);
    if (!t) {
      t = { drops: 0, curves: 0 };
      terminals.set(key, t);
    }
    if (edge.kind === "drop" || edge.kind === "drop-bend") t.drops++;
    else t.curves++;
  }
  for (const [id, pos] of positions) {
    const childTopX = pos.x + HALF_CARD;
    const childTopY = pos.y + STITCH;
    // A NaN child position never matched any endpoint under ===; skip
    // before the string-key lookup would falsely match a "NaN" key.
    if (Number.isNaN(childTopX) || Number.isNaN(childTopY)) continue;
    const t = terminals.get(`${childTopX}|${childTopY}`);
    const drops = t?.drops ?? 0;
    const curves = t?.curves ?? 0;
    if (drops === 0 && curves === 0) continue; // child has no placed parents
    if (drops > 0 && curves > 0) {
      brokenEdges.push({
        kind: "long-bus-curve",
        reason: `INV-8: child ${id} has both drops (${drops}) and long-bus-curves (${curves}) terminating at its top-stitch`,
        points: [childTopX, childTopY, drops, curves],
      });
    }
    if (drops > 1) {
      brokenEdges.push({
        kind: "drop",
        reason: `INV-8: child ${id} has ${drops} drops terminating at its top-stitch (must be exactly 1)`,
        points: [childTopX, childTopY, drops, 0],
      });
    }
  }

  // Card overlap check
  const overlappingCards: LintReport["overlappingCards"] = [];
  for (const [y, arr] of byY) {
    arr.sort((a, b) => a.x - b.x);
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1];
      const cur = arr[i];
      if (cur.x - prev.x < SLOT.SLOT_W - TOLERANCE) {
        overlappingCards.push({ a: prev.id, b: cur.id, y });
      }
    }
  }

  // V6 Step 4: cross-family bus collision check. INV-6 already enforces
  // bus y values land on lane-step-aligned offsets, so "same y" is the
  // exact condition for two buses to share a lane. We then check x-range
  // overlap. Any reported pair is the visible bus-stripe bug from S7/S8.
  const buses: Array<{ y: number; left: number; right: number }> = [];
  for (const edge of edges) {
    if (edge.kind !== "bus") continue;
    const left = Math.min(edge.points[0], edge.points[2]);
    const right = Math.max(edge.points[0], edge.points[2]);
    buses.push({ y: edge.points[1], left, right });
  }
  // Same-y is the only case that can collide, so bucket by y first —
  // the global O(buses²) pair scan was measurable at 13k cards. Pair
  // order within a bucket matches the original edge order (pairs from
  // different y-groups interleave differently than the old global
  // scan, but the SET of reported pairs is identical). NaN-y buses are
  // excluded: under the old `y !== y` check NaN never equaled itself,
  // while Map's SameValueZero would bucket all NaN buses together.
  const crossFamilyBusCollisions: LintReport["crossFamilyBusCollisions"] = [];
  const busesByY = new Map<number, Array<{ left: number; right: number }>>();
  for (const bus of buses) {
    if (Number.isNaN(bus.y)) continue;
    const arr = busesByY.get(bus.y);
    if (arr) arr.push(bus);
    else busesByY.set(bus.y, [bus]);
  }
  // The pair scan is O(k²) within a y-bucket, and it REPORTS O(k²) too:
  // a saturated lane on a dense row already produced ~56k pairs in
  // everyone mode before leftover-component packing existed, and packing
  // puts many more families on the same rows. Past the first few
  // thousand the report tells a reader nothing they don't already know
  // ("this row's lanes are saturated"), so cap it and stop scanning —
  // the cap bounds the work, not just the array. Every fixture reports
  // 0 here, so no golden is affected.
  outer: for (const [y, group] of busesByY) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (!(a.right < b.left || b.right < a.left)) {
          crossFamilyBusCollisions.push({
            y,
            aRange: [a.left, a.right],
            bRange: [b.left, b.right],
          });
          if (crossFamilyBusCollisions.length >= MAX_BUS_COLLISION_REPORTS) {
            break outer;
          }
        }
      }
    }
  }

  return {
    brokenEdges,
    overlappingCards,
    crossFamilyBusCollisions,
    totalEdges: edges.length,
    totalCards: positions.size,
  };
}
