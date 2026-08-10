import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { buildEdgePaths, edgeToPath, type PathBBox } from "../edge-paths";
import type { RoutedEdge } from "../edge-routing";
import { FIXTURE_REGISTRY, threeGenPedigree } from "./fixtures";

// Bounding boxes on the built edge paths.
//
// The viewer uses these to decide which <path> elements to MOUNT: at 13k
// people the edge layer is tens of thousands of SVG nodes and the <svg>
// deliberately does not clip (overflow: visible, so negative-coordinate
// ancestor connectors stay visible), so not mounting is the only saving
// available. A bbox that is too small is a missing relationship line, so
// these tests care about containment far more than about tightness.

// Every coordinate the edge actually draws through. For long-bus-curve
// the control points are derived from the endpoints and lie between them
// (see longBusCurvePath), so the endpoints bound the curve.
function pointsOf(edge: RoutedEdge): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < edge.points.length; i += 2) {
    out.push([edge.points[i], edge.points[i + 1]]);
  }
  return out;
}

function contains(b: PathBBox, x: number, y: number): boolean {
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

test("every family bbox contains every point of every edge in that family", () => {
  for (const { name, make } of FIXTURE_REGISTRY) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const built = buildEdgePaths(layout.edges);
    const boxByKey = new Map(built.familyPaths.map((f) => [f.familyKey, f.bbox]));

    for (const edge of layout.edges) {
      if (
        edge.kind === "long-bus-curve" ||
        edge.kind === "partner-thin" ||
        edge.kind === "cross-gen"
      ) {
        continue;
      }
      const key = edge.familyKey ?? "(orphan)";
      const box = boxByKey.get(key);
      expect(box, `${name}: family ${key} has no bbox`).toBeDefined();
      for (const [x, y] of pointsOf(edge)) {
        expect(
          contains(box!, x, y),
          `${name}: ${edge.kind} point (${x},${y}) outside family ${key} bbox ` +
            `[${box!.minX},${box!.minY}]-[${box!.maxX},${box!.maxY}]`
        ).toBe(true);
      }
    }
  }
});

test("segment bboxes contain their own segment, on every fixture", () => {
  for (const { name, make } of FIXTURE_REGISTRY) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const built = buildEdgePaths(layout.edges);
    const groups: Array<[string, RoutedEdge["kind"], typeof built.crossGenSegs]> =
      [
        ["longBusCurveSegs", "long-bus-curve", built.longBusCurveSegs],
        ["partnerThinSegs", "partner-thin", built.partnerThinSegs],
        ["crossGenSegs", "cross-gen", built.crossGenSegs],
      ];
    for (const [label, kind, segs] of groups) {
      const edges = layout.edges.filter((e) => e.kind === kind);
      expect(segs.length, `${name}: ${label} count`).toBe(edges.length);
      for (let i = 0; i < edges.length; i++) {
        expect(segs[i].d, `${name}: ${label}[${i}] path`).toBe(
          edgeToPath(edges[i])
        );
        for (const [x, y] of pointsOf(edges[i])) {
          expect(
            contains(segs[i].bbox, x, y),
            `${name}: ${label}[${i}] point (${x},${y}) outside its own bbox`
          ).toBe(true);
        }
      }
    }
  }
});

test("the joined strings still contain exactly their segments", () => {
  // The joined fields are what the debug page renders; the per-segment
  // arrays are additive. Neither may drift from the other.
  const fx = threeGenPedigree();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });
  const built = buildEdgePaths(layout.edges);
  expect(built.partnerThin).toBe(
    built.partnerThinSegs.map((s) => s.d).join(" ")
  );
  expect(built.crossGen).toBe(built.crossGenSegs.map((s) => s.d).join(" "));
  expect(built.longBusCurves).toBe(
    built.longBusCurveSegs.map((s) => s.d).join(" ")
  );
  expect(built.endedPartner).toBe(
    built.endedPartnerSegs.map((s) => s.d).join(" ")
  );
});

test("trunk-riser renders as a straight M..L segment and folds into its family's path", () => {
  // trunk-riser is unknown to edgeToPath's special-cased kinds
  // (long-bus-curve, drop-bend) and to buildEdgePaths' three
  // partner-connector buckets, so it must fall through both defaults
  // with zero renderer-specific code — that's the whole point of the
  // additive design (see edge-routing.ts's EdgeKind doc comment).
  const riser: RoutedEdge = {
    kind: "trunk-riser",
    points: [65, 35, 65, 69],
    familyKey: "PA|PB",
  };
  expect(edgeToPath(riser)).toBe("M65 35 L65 69");

  const trunk: RoutedEdge = {
    kind: "trunk",
    points: [65, 69, 65, 120],
    familyKey: "PA|PB",
  };
  const built = buildEdgePaths([trunk, riser]);
  expect(built.familyPaths.length).toBe(1);
  expect(built.familyPaths[0].familyKey).toBe("PA|PB");
  expect(built.familyPaths[0].d).toBe(
    `${edgeToPath(trunk)} ${edgeToPath(riser)}`
  );
});

test("a bbox is padded, never tight", () => {
  // A stroke has width and joins overhang their vertices, so a bbox that
  // exactly hugs the geometry would cull a path whose visible ink still
  // reaches into the viewport.
  const edges: RoutedEdge[] = [
    { kind: "bus", points: [100, 200, 400, 200], familyKey: "fam" },
  ];
  const [fam] = buildEdgePaths(edges).familyPaths;
  expect(fam.bbox.minX).toBeLessThan(100);
  expect(fam.bbox.maxX).toBeGreaterThan(400);
  // Padding applies on the zero-extent axis too — a horizontal bus has
  // no height of its own but is still several pixels tall on screen.
  expect(fam.bbox.minY).toBeLessThan(200);
  expect(fam.bbox.maxY).toBeGreaterThan(200);
});
