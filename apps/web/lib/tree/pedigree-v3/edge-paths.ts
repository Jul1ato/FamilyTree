import type { RoutedEdge } from "./edge-routing";
import { longBusCurvePath } from "./edge-routing";

// Edge-paths — turn a flat list of `RoutedEdge` into SVG path strings
// grouped by family. Each family becomes ONE <path> element so the
// consumer can attach a single hover handler per family (rather than
// per-edge), which keeps hover-highlight cheap even on large trees.
// Lines that don't belong to a parents-set family (partner-thin,
// cross-gen) and the long-bus-curve fallback are returned as separate
// paths.

// Axis-aligned bounds of everything a path covers, in canvas
// coordinates, padded so a stroke joint near the edge is never clipped
// by a viewport test. Present so a renderer can skip MOUNTING paths that
// are nowhere near the viewport — at 13k people the edge layer is tens
// of thousands of SVG nodes, and mounting them all is a real cost even
// though the layer itself never re-lays-out.
export interface PathBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

// Padding on every bbox. Generous on purpose: the cost of an
// unnecessarily-mounted path is one SVG node, the cost of a wrongly
// culled one is a missing relationship line.
const BBOX_PAD = 100;

export interface FamilyPath {
  familyKey: string;
  d: string;
  bbox: PathBBox;
}

// One segment of a non-family group, kept individually addressable so
// the renderer can window it. The joined `longBusCurves` / `partnerThin`
// / `crossGen` / `endedPartner` strings below remain for consumers that
// want the whole layer in one node (the debug page does).
export interface PathSegment {
  d: string;
  bbox: PathBBox;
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
  // Per-segment views of the three groups above, for windowed rendering.
  longBusCurveSegs: PathSegment[];
  partnerThinSegs: PathSegment[];
  crossGenSegs: PathSegment[];
  endedPartnerSegs: PathSegment[];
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
  const familyBBox = new Map<string, PathBBox>();
  const longBusBuf: string[] = [];
  const partnerThinBuf: string[] = [];
  const crossGenBuf: string[] = [];
  const endedPartnerBuf: string[] = [];
  const longBusSegs: PathSegment[] = [];
  const partnerThinSegs: PathSegment[] = [];
  const crossGenSegs: PathSegment[] = [];
  const endedPartnerSegs: PathSegment[] = [];
  const endedLabels: EndedLabel[] = [];

  const isPartnerKind = (k: RoutedEdge["kind"]) =>
    k === "couple" || k === "partner-thin" || k === "cross-gen";

  // Bounds are computed HERE, in the same pass, because `edge.points` is
  // the only place the geometry exists as numbers — once `edgeToPath`
  // has turned it into a `d` string the coordinates are gone and
  // recovering them would mean parsing SVG.
  //
  // A long-bus-curve's control points are derived from its two endpoints
  // and always lie between them in y and on one of the two x values
  // (see longBusCurvePath), so the endpoint bounds contain the curve.
  const growBy = (box: PathBBox, edge: RoutedEdge): void => {
    const p = edge.points;
    for (let i = 0; i + 1 < p.length; i += 2) {
      const x = p[i];
      const y = p[i + 1];
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (y < box.minY) box.minY = y;
      if (y > box.maxY) box.maxY = y;
    }
  };
  const boxOf = (edge: RoutedEdge): PathBBox => {
    const box: PathBBox = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    growBy(box, edge);
    return pad(box);
  };

  for (const edge of edges) {
    if (isPartnerKind(edge.kind) && edge.ended) {
      const d = edgeToPath(edge);
      endedPartnerBuf.push(d);
      endedPartnerSegs.push({ d, bbox: boxOf(edge) });
      const [x1, y1, x2, y2] = edge.points;
      endedLabels.push({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, year: edge.endedYear ?? null });
    }

    if (edge.kind === "long-bus-curve") {
      const d = edgeToPath(edge);
      longBusBuf.push(d);
      longBusSegs.push({ d, bbox: boxOf(edge) });
      continue;
    }
    if (edge.kind === "partner-thin") {
      const d = edgeToPath(edge);
      partnerThinBuf.push(d);
      partnerThinSegs.push({ d, bbox: boxOf(edge) });
      continue;
    }
    if (edge.kind === "cross-gen") {
      const d = edgeToPath(edge);
      crossGenBuf.push(d);
      crossGenSegs.push({ d, bbox: boxOf(edge) });
      continue;
    }
    // trunk / bus / drop / drop-bend / couple — bucket by familyKey.
    const key = edge.familyKey ?? "(orphan)";
    let bucket = familyPathBuf.get(key);
    if (!bucket) {
      bucket = [];
      familyPathBuf.set(key, bucket);
      familyBBox.set(key, {
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
      });
      familyOrder.push(key);
    }
    bucket.push(edgeToPath(edge));
    growBy(familyBBox.get(key)!, edge);
  }

  return {
    familyPaths: familyOrder.map((key) => ({
      familyKey: key,
      d: (familyPathBuf.get(key) ?? []).join(" "),
      bbox: pad(familyBBox.get(key)!),
    })),
    longBusCurves: longBusBuf.join(" "),
    partnerThin: partnerThinBuf.join(" "),
    crossGen: crossGenBuf.join(" "),
    longBusCurveSegs: longBusSegs,
    partnerThinSegs,
    crossGenSegs,
    endedPartnerSegs,
    endedPartner: endedPartnerBuf.join(" "),
    endedLabels,
  };
}

// Pads in place and returns the same object. A degenerate box (no finite
// points — only reachable if an edge had an empty `points` array) is
// left as-is: Infinity bounds intersect nothing, so such a path is
// simply never mounted, which is the right outcome for geometry we
// cannot locate.
function pad(box: PathBBox): PathBBox {
  if (!Number.isFinite(box.minX)) return box;
  box.minX -= BBOX_PAD;
  box.minY -= BBOX_PAD;
  box.maxX += BBOX_PAD;
  box.maxY += BBOX_PAD;
  return box;
}
