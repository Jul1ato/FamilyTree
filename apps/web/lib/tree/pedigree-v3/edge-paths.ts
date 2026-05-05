import type { RoutedEdge } from "./edge-routing";
import { longBusCurvePath } from "./edge-routing";

// Edge-paths — turn a flat list of `RoutedEdge` into SVG path strings
// grouped by family, with "bridge" arcs added at every interior crossing
// of a vertical and an unrelated horizontal so the topology is
// unambiguous at any zoom level.
//
// Each family becomes ONE <path> element so the consumer can attach a
// single hover handler per family (rather than per-edge), which keeps
// hover-highlight cheap even on large trees. Lines that don't belong to
// a parents-set family (partner-thin, cross-gen) and the long-bus-curve
// fallback are returned as separate paths.

const BRIDGE_R = 4; // px — radius of the small arc that "hops over" a crossing.

export interface FamilyPath {
  familyKey: string;
  d: string;
}

export interface BuiltEdgePaths {
  // One path per family — covers trunk + bus + drop + drop-bend + couple
  // for that family, with bridge arcs on verticals at cross-family
  // crossings. Order is insertion-order of families (stable for any
  // given input).
  familyPaths: FamilyPath[];
  // Long-bus-curve edges, rendered as their own group (curves don't
  // bridge).
  longBusCurves: string;
  // Partner-thin (dashed faint).
  partnerThin: string;
  // Cross-gen (dashed faint).
  crossGen: string;
}

interface VerticalSeg {
  x: number;
  yMin: number;
  yMax: number;
}

interface HorizontalSeg {
  y: number;
  xMin: number;
  xMax: number;
}

// Extract all axis-aligned segments from an edge so we can index them
// for crossing detection. drop-bend has 4 segments (2 vertical + 2
// horizontal). long-bus-curve and the diagonal partner connectors have
// no orthogonal segments to extract.
function segmentsOf(edge: RoutedEdge): {
  verticals: VerticalSeg[];
  horizontals: HorizontalSeg[];
} {
  const verticals: VerticalSeg[] = [];
  const horizontals: HorizontalSeg[] = [];
  const p = edge.points;

  if (edge.kind === "long-bus-curve") {
    return { verticals, horizontals };
  }
  if (edge.kind === "cross-gen" || edge.kind === "partner-thin") {
    // Diagonal — skipped for bridge detection.
    return { verticals, horizontals };
  }

  const segCount = edge.kind === "drop-bend" ? 4 : 1;
  for (let i = 0; i < segCount; i++) {
    const x1 = p[i * 2];
    const y1 = p[i * 2 + 1];
    const x2 = p[(i + 1) * 2];
    const y2 = p[(i + 1) * 2 + 1];
    if (x1 === x2 && y1 !== y2) {
      verticals.push({
        x: x1,
        yMin: Math.min(y1, y2),
        yMax: Math.max(y1, y2),
      });
    } else if (y1 === y2 && x1 !== x2) {
      horizontals.push({
        y: y1,
        xMin: Math.min(x1, x2),
        xMax: Math.max(x1, x2),
      });
    }
  }
  return { verticals, horizontals };
}

// For each vertical segment, compute the y-coordinates where it
// strictly-interior crosses some horizontal (also strictly-interior).
// Endpoint touches (T-junctions, shared corners) are excluded — those
// are not "crossings" visually, just connections.
function bridgesForVertical(
  v: VerticalSeg,
  allHorizontals: HorizontalSeg[]
): number[] {
  const bridges: number[] = [];
  for (const h of allHorizontals) {
    if (h.y <= v.yMin || h.y >= v.yMax) continue; // not interior in vertical
    if (v.x <= h.xMin || v.x >= h.xMax) continue; // not interior in horizontal
    bridges.push(h.y);
  }
  return bridges;
}

// Render a vertical from y1 → y2 at x with bridge arcs at each crossing.
// Each arc is a small semicircle bulging right (sweep=1 when descending,
// sweep=0 when ascending), keeping the visual orientation consistent.
function verticalWithBridges(
  x: number,
  y1: number,
  y2: number,
  crossings: number[]
): string {
  const dir = y2 > y1 ? 1 : -1;
  // Sort crossings in the direction of traversal so we draw them in order.
  const sorted = [...crossings].sort((a, b) => (a - b) * dir);
  const sweep = dir > 0 ? 1 : 0;
  let d = `M${x} ${y1}`;
  for (const cy of sorted) {
    const before = cy - dir * BRIDGE_R;
    const after = cy + dir * BRIDGE_R;
    d += ` L${x} ${before} A${BRIDGE_R} ${BRIDGE_R} 0 0 ${sweep} ${x} ${after}`;
  }
  d += ` L${x} ${y2}`;
  return d;
}

// Convert one edge to its SVG `d` string, threading bridge arcs through
// the verticals.
function edgeToPath(
  edge: RoutedEdge,
  allHorizontals: HorizontalSeg[]
): string {
  const p = edge.points;

  if (edge.kind === "long-bus-curve") {
    return longBusCurvePath(p[0], p[1], p[2], p[3]);
  }
  if (edge.kind === "cross-gen" || edge.kind === "partner-thin") {
    return `M${p[0]} ${p[1]} L${p[2]} ${p[3]}`;
  }

  const segCount = edge.kind === "drop-bend" ? 4 : 1;
  let d = "";
  for (let i = 0; i < segCount; i++) {
    const x1 = p[i * 2];
    const y1 = p[i * 2 + 1];
    const x2 = p[(i + 1) * 2];
    const y2 = p[(i + 1) * 2 + 1];

    if (x1 === x2 && y1 !== y2) {
      // Vertical — may need bridges.
      const bridges = bridgesForVertical(
        { x: x1, yMin: Math.min(y1, y2), yMax: Math.max(y1, y2) },
        allHorizontals
      );
      d += (i === 0 ? "" : " ") + verticalWithBridges(x1, y1, y2, bridges);
    } else if (y1 === y2 && x1 !== x2) {
      // Horizontal — straight, no bridges (we always bridge the vertical).
      d += `${i === 0 ? "" : " "}M${x1} ${y1} L${x2} ${y2}`;
    } else if (x1 === x2 && y1 === y2) {
      // Zero-length — skip.
    } else {
      // Diagonal (shouldn't happen for trunk/bus/drop/drop-bend/couple).
      d += `${i === 0 ? "" : " "}M${x1} ${y1} L${x2} ${y2}`;
    }
  }
  return d;
}

// Public entry point. Returns one path string per family (covering
// trunk + bus + drop + drop-bend + couple) with bridges threaded through
// the verticals, plus the unbridged long-bus-curve / partner-thin /
// cross-gen path strings.
export function buildEdgePaths(edges: RoutedEdge[]): BuiltEdgePaths {
  // Index ALL horizontal segments across ALL edges for crossing detection.
  // Includes bus segments, drop-bend's horizontal stubs, and couple
  // connectors. Diagonals (cross-gen, partner-thin) and long-bus-curves
  // are skipped — bridging would be ill-defined on those.
  const allHorizontals: HorizontalSeg[] = [];
  for (const edge of edges) {
    const { horizontals } = segmentsOf(edge);
    for (const h of horizontals) allHorizontals.push(h);
  }

  const familyOrder: string[] = [];
  const familyPathBuf = new Map<string, string[]>();
  const longBusBuf: string[] = [];
  const partnerThinBuf: string[] = [];
  const crossGenBuf: string[] = [];

  for (const edge of edges) {
    if (edge.kind === "long-bus-curve") {
      longBusBuf.push(edgeToPath(edge, allHorizontals));
      continue;
    }
    if (edge.kind === "partner-thin") {
      partnerThinBuf.push(edgeToPath(edge, allHorizontals));
      continue;
    }
    if (edge.kind === "cross-gen") {
      crossGenBuf.push(edgeToPath(edge, allHorizontals));
      continue;
    }
    // trunk / bus / drop / drop-bend / couple — bucket by familyKey.
    const key = edge.familyKey ?? "(orphan)";
    let bucket = familyPathBuf.get(key);
    if (!bucket) {
      bucket = [];
      familyPathBuf.set(key, bucket);
      familyOrder.push(key);
    }
    bucket.push(edgeToPath(edge, allHorizontals));
  }

  return {
    familyPaths: familyOrder.map((key) => ({
      familyKey: key,
      d: (familyPathBuf.get(key) ?? []).join(" "),
    })),
    longBusCurves: longBusBuf.join(" "),
    partnerThin: partnerThinBuf.join(" "),
    crossGen: crossGenBuf.join(" "),
  };
}
