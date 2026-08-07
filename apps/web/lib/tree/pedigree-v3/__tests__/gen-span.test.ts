import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { threeGenPedigree, deepPedigree, FIXTURE_REGISTRY } from "./fixtures";

// PedigreeV3Layout.genSpan / minGen / maxGen.
//
// Regression cover for the "7 generations" bug. Three separate call
// sites (the V6 worker handler, the V6 main-thread fallback, and the
// debug-v2 page) each derived the generation count as
//
//   1 + nodes.reduce((m, n) => Math.max(m, n.gen), 0)
//
// which is wrong twice over on a SIGNED gen map: seeding the max at 0
// pins the result to descendant depth, and adding 1 to a max is only a
// count when the minimum is 0. On a tree whose focal has 12 ancestor
// generations and 6 descendant generations it reported 7. The layout
// now computes the span once and every consumer reads it.

test("genSpan counts ancestor generations, not just descendants", () => {
  // threeGenPedigree: focal F at gen 0, Dad/Mom at -1, the four
  // grandparents at -2. Every node is at or above the focal, so the old
  // max-seeded-at-0 formula returned 1 — the bug in its purest form.
  const fx = threeGenPedigree();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
  });
  expect(layout.minGen).toBe(-2);
  expect(layout.maxGen).toBe(0);
  expect(layout.genSpan).toBe(3);
});

test("genSpan spans a deep ancestor chain", () => {
  const fx = deepPedigree();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
  });
  expect(layout.minGen).toBeLessThan(0);
  expect(layout.genSpan).toBe(layout.maxGen - layout.minGen + 1);
  expect(layout.genSpan).toBeGreaterThan(layout.maxGen + 1);
});

test("genSpan agrees with the node map on every fixture", () => {
  for (const { name, make } of FIXTURE_REGISTRY) {
    const fx = make();
    for (const placement of ["v4", "v5"] as const) {
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
      });
      const gens = [...layout.nodes.values()].map((n) => n.gen);
      expect(gens.length, `${name}/${placement}: fixture placed nothing`).
        toBeGreaterThan(0);
      expect(layout.minGen, `${name}/${placement}: minGen`).toBe(
        Math.min(...gens)
      );
      expect(layout.maxGen, `${name}/${placement}: maxGen`).toBe(
        Math.max(...gens)
      );
      expect(layout.genSpan, `${name}/${placement}: genSpan`).toBe(
        Math.max(...gens) - Math.min(...gens) + 1
      );
    }
  }
});

test("genSpan is 0 for an empty layout", () => {
  const fx = threeGenPedigree();
  // Unknown focal → the pipeline's EMPTY sentinel.
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: "does-not-exist",
    mode: "everyone",
  });
  expect(layout.nodes.size).toBe(0);
  expect(layout.genSpan).toBe(0);
  expect(layout.minGen).toBe(0);
  expect(layout.maxGen).toBe(0);
});
