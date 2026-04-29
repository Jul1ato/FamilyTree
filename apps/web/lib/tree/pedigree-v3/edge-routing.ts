import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";

// V5 — Per-child Bezier curves (no trunk-and-bus).
//
// Each child gets ONE curve from EACH of its placed parents. The curve
// is a cubic Bezier from parent-bottom-center to child-top-center,
// with control points at the same x as the endpoints but pulled to
// the mid-gen-gap y. When parent and child are vertically aligned the
// curve is a straight vertical line; when offset, a smooth S-curve.
//
// This eliminates the bus-merging visual confusion that V4's trunk-
// and-bus suffered on wide canvases (S8 image showed parallel buses
// blurring into a horizontal stripe).
//
// Plus partner connectors:
//   • COUPLE — short horizontal between two partners with shared kids
//   • PARTNER-THIN — partners-without-shared-kids; faint dashed
//   • CROSS-GEN  — partners in different gens; diagonal
// Long-distance partner edges (>2*SLOT_W or >1.5*ROW_H) are skipped.

export type EdgeKind =
  | "parent-child"
  | "couple"
  | "partner-thin"
  | "cross-gen";

export interface RoutedEdge {
  kind: EdgeKind;
  // For straight edges (couple, partner-thin, cross-gen): [x1,y1,x2,y2].
  // For parent-child Bezier: [parentX, parentY, childX, childY] (start/end);
  // the renderer builds the cubic Bezier path from these four values.
  points: number[];
}

const HALF_CARD = SLOT.SLOT_W / 2;
const STITCH = 1;

export function routeEdges(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): RoutedEdge[] {
  const edges: RoutedEdge[] = [];

  // ── Per parent-child pair: one Bezier curve ─────────────────────
  for (const [childId, childPos] of positions) {
    const parents = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (parents.length === 0) continue;
    const childTopX = roundPx(childPos.x + HALF_CARD);
    const childTopY = roundPx(childPos.y + STITCH);
    for (const pid of parents) {
      const pp = positions.get(pid)!;
      const parentBottomX = roundPx(pp.x + HALF_CARD);
      const parentBottomY = roundPx(pp.y + SLOT.CARD_H - STITCH);
      edges.push({
        kind: "parent-child",
        points: [parentBottomX, parentBottomY, childTopX, childTopY],
      });
    }
  }

  // ── Partner edges ───────────────────────────────────────────────
  // Detect couples-with-shared-kids: pairs of parents who jointly
  // appear in some child's parents list.
  const sharedKidPair = new Set<string>();
  for (const [childId] of positions) {
    const parents = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (parents.length !== 2) continue;
    const [a, b] = parents.slice().sort();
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

// Build a cubic Bezier SVG path string for a parent-child edge.
// Control points at endpoint x, mid-y → vertical when aligned, smooth S-curve when offset.
export function bezierPathFor(parentX: number, parentY: number, childX: number, childY: number): string {
  const midY = (parentY + childY) / 2;
  return `M${parentX} ${parentY} C${parentX} ${midY} ${childX} ${midY} ${childX} ${childY}`;
}
