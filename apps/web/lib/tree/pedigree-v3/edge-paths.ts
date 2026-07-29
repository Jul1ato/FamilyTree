import type { RoutedEdge } from "./edge-routing";
import { longBusCurvePath } from "./edge-routing";

// Edge-paths — turn a flat list of `RoutedEdge` into SVG path strings
// grouped by family. Each family becomes ONE <path> element so the
// consumer can attach a single hover handler per family (rather than
// per-edge), which keeps hover-highlight cheap even on large trees.
// Lines that don't belong to a parents-set family (partner-thin,
// cross-gen) and the long-bus-curve fallback are returned as separate
// paths.

export interface FamilyPath {
  familyKey: string;
  d: string;
}

export interface EndedLabel {
  x: number;
  y: number;
  year: string | null;
}

export interface BuiltEdgePaths {
  // One path per family — covers trunk + bus + drop + drop-bend + couple
  // for that family. Order is insertion-order of families (stable for
  // any given input).
  familyPaths: FamilyPath[];
  // Long-bus-curve edges, rendered as their own group.
  longBusCurves: string;
  // Partner-thin (dashed faint).
  partnerThin: string;
  // Cross-gen (dashed faint).
  crossGen: string;
  // Overlay-only: partner edges (couple / partner-thin / cross-gen)
  // flagged `ended` (migration 0037). Drawn on top of the normal path
  // (which is untouched — a couple edge still belongs to its family
  // path above) as a dashed gray line + "gesch./div. YYYY" label at the
  // segment midpoint. Geometry duplicates the underlying edge; this is
  // additive rendering, not a routing change.
  endedPartner: string;
  endedLabels: EndedLabel[];
}

// Convert one edge to its SVG `d` string. drop-bend renders as a
// 5-vertex polyline; long-bus-curve as a Bezier path; everything else
// as a straight `M..L..` segment.
export function edgeToPath(edge: RoutedEdge): string {
  const p = edge.points;

  if (edge.kind === "long-bus-curve") {
    return longBusCurvePath(p[0], p[1], p[2], p[3]);
  }
  if (edge.kind === "drop-bend") {
    return `M${p[0]} ${p[1]} L${p[2]} ${p[3]} L${p[4]} ${p[5]} L${p[6]} ${p[7]} L${p[8]} ${p[9]}`;
  }
  return `M${p[0]} ${p[1]} L${p[2]} ${p[3]}`;
}

// Public entry point. Returns one path string per family (covering
// trunk + bus + drop + drop-bend + couple) plus the long-bus-curve /
// partner-thin / cross-gen path strings.
export function buildEdgePaths(edges: RoutedEdge[]): BuiltEdgePaths {
  const familyOrder: string[] = [];
  const familyPathBuf = new Map<string, string[]>();
  const longBusBuf: string[] = [];
  const partnerThinBuf: string[] = [];
  const crossGenBuf: string[] = [];
  const endedPartnerBuf: string[] = [];
  const endedLabels: EndedLabel[] = [];

  const isPartnerKind = (k: RoutedEdge["kind"]) =>
    k === "couple" || k === "partner-thin" || k === "cross-gen";

  for (const edge of edges) {
    if (isPartnerKind(edge.kind) && edge.ended) {
      endedPartnerBuf.push(edgeToPath(edge));
      const [x1, y1, x2, y2] = edge.points;
      endedLabels.push({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, year: edge.endedYear ?? null });
    }

    if (edge.kind === "long-bus-curve") {
      longBusBuf.push(edgeToPath(edge));
      continue;
    }
    if (edge.kind === "partner-thin") {
      partnerThinBuf.push(edgeToPath(edge));
      continue;
    }
    if (edge.kind === "cross-gen") {
      crossGenBuf.push(edgeToPath(edge));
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
    bucket.push(edgeToPath(edge));
  }

  return {
    familyPaths: familyOrder.map((key) => ({
      familyKey: key,
      d: (familyPathBuf.get(key) ?? []).join(" "),
    })),
    longBusCurves: longBusBuf.join(" "),
    partnerThin: partnerThinBuf.join(" "),
    crossGen: crossGenBuf.join(" "),
    endedPartner: endedPartnerBuf.join(" "),
    endedLabels,
  };
}
