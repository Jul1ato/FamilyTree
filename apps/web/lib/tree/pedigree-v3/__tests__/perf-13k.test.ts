import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { largeSyntheticTree } from "./fixtures";

// M5 — performance guards at real-tree scale. The production HZB
// import is 13,307 persons; largeSyntheticTree() builds a
// deterministic ~12.4k-person analogue (full depth-10 ahnentafel +
// sibling/cousin subtrees + focal descendants).
//
// Two budgets, matching how the app actually runs:
//   • production mode (what the viewer computes per focus change,
//     bounded by gensUp/gensDown) — the render-spike gate: ≤ 150 ms.
//   • everyone mode over the FULL 12.4k graph — never a per-click
//     path, but must stay debuggable: ≤ 600 ms (measured ~340 ms
//     standalone; headroom is for CI variance and the shared vitest
//     process). Actual numbers are logged so drift is visible.
test("13k-person tree lays out within budget under v5", () => {
  const fx = largeSyntheticTree();

  // Warm-up run so JIT compilation doesn't count against the budget.
  computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });

  const t0 = performance.now();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });
  const ms = performance.now() - t0;

  const t1 = performance.now();
  const prodLayout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "production",
    gensUp: 6,
    gensDown: 6,
    placement: "v5",
  });
  const prodMs = performance.now() - t1;

  console.log(
    `perf-13k everyone: ${fx.personCount} persons, ${layout.nodes.size} placed, ` +
      `${layout.edges.length} edges, ${ms.toFixed(1)} ms | ` +
      `production: ${prodLayout.nodes.size} placed, ${prodMs.toFixed(1)} ms`
  );

  // Everyone in this fixture is connected to the focal, so everyone
  // must be classified and placed.
  expect(layout.nodes.size).toBe(fx.personCount);
  expect(ms).toBeLessThan(600);
  expect(layout.lint.brokenEdges).toEqual([]);
  expect(layout.lint.overlappingCards).toEqual([]);
  // No bus-collision assert in everyone mode: a depth-10 ahnentafel
  // packs 512 x-overlapping families into one generation, which
  // saturates the 12-lane stagger band by construction (LANE_COUNT in
  // types.ts). Pre-existing at this density — v4 produces ~108k
  // colliding pairs here, v5 ~56k (centering shortens buses). The
  // production-mode block below is the lint-clean gate.

  expect(prodLayout.nodes.size).toBeGreaterThan(0);
  expect(prodMs).toBeLessThan(150);
  expect(prodLayout.lint.brokenEdges).toEqual([]);
  expect(prodLayout.lint.overlappingCards).toEqual([]);
  expect(prodLayout.lint.crossFamilyBusCollisions).toEqual([]);
});
