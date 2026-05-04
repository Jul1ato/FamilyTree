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
  totalEdges: number;
  totalCards: number;
}

const HALF_CARD = SLOT.SLOT_W / 2;
const TOLERANCE = 0; // px — after integer-rounding pass, no slack
const STITCH = 1;

export function lintLayout(
  positions: Map<string, { x: number; y: number }>,
  edges: RoutedEdge[]
): LintReport {
  // Build sets of valid coords per card. Drop endpoints land at
  // cardTop + STITCH; trunk starts at cardBottom - STITCH.
  const cardTopsStitched = new Set<number>();
  const cardBottomsStitched = new Set<number>();
  const cardCenters = new Set<number>();
  const byY = new Map<number, Array<{ id: string; x: number }>>();
  for (const [id, pos] of positions) {
    cardTopsStitched.add(pos.y + STITCH);
    cardBottomsStitched.add(pos.y + SLOT.CARD_H - STITCH);
    cardCenters.add(pos.x + HALF_CARD);
    const arr = byY.get(pos.y);
    if (arr) arr.push({ id, x: pos.x });
    else byY.set(pos.y, [{ id, x: pos.x }]);
  }

  const has = (set: Set<number>, v: number) => {
    for (const e of set) if (Math.abs(e - v) <= TOLERANCE) return true;
    return false;
  };

  const brokenEdges: LintReport["brokenEdges"] = [];

  for (const edge of edges) {
    const p = edge.points;
    if (p.length < 4) continue;
    const [x1, , x2] = p;

    // V6 Step 1: minimal shim — the retired "parent-child" branch is
    // gone; trunk/bus/drop edge-kind validation is added in Step 3
    // alongside the long-bus-curve INVs (INV-3..INV-8 per Section 2).
    if (edge.kind === "couple") {
      // Endpoints should be card-edge xs at same y.
    } else if (edge.kind === "cross-gen" || edge.kind === "partner-thin") {
      // Endpoints should each be a card center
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
  }

  // Overlap check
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

  return {
    brokenEdges,
    overlappingCards,
    totalEdges: edges.length,
    totalCards: positions.size,
  };
}
