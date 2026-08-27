import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { SLOT } from "../types";
import { largeMultiComponentTree, largeSyntheticTree } from "./fixtures";

// M5 — performance guards at real-tree scale. The production HZB
// import is 13,307 persons; largeSyntheticTree() builds a
// deterministic ~12.4k-person analogue (full depth-10 ahnentafel +
// sibling/cousin subtrees + focal descendants).
//
// Two budgets, matching how the app actually runs:
//   • production mode (what the viewer computes per focus change,
//     bounded by gensUp/gensDown) — the render-spike gate: ≤ 150 ms.
//   • everyone mode over the FULL 12.4k graph — never a per-click
//     path, but must stay debuggable: ≤ 600 ms. Measured ~340 ms when
//     this budget was written; V5.1 brought it to ~100 ms by removing
//     the Step-7 spouse-insertion row shuffles. Actual numbers are
//     logged so drift is visible.
//
// Read the headroom with care. The Step-6 collision scan is O(cousin
// cards × row length), i.e. QUADRATIC in a wide pedigree, so 6x time
// headroom is only ~2.4x headroom in person count (√6): a tree around
// 30k persons would breach the everyone budget. This test asserts a
// fixed n and so can never detect that drift on its own.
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

// The same scale, but shaped like a REAL import rather than one perfect
// pedigree: an unrelated clan, in-law parents behind a hundred
// married-in spouses, and a handful of people with no relations at all.
// Julian's HZB tree is this shape, and it is why "everyone" mode showed
// 972 of 13,307 people. Two things are on trial here — that the packing
// pass reaches EVERY one of them, and that running the placement
// pipeline a few hundred more times still fits the same 600 ms budget.
test("13k-person multi-component tree is laid out completely, within budget", () => {
  const fx = largeMultiComponentTree();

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

  const withoutPacking = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
    packing: "off",
  });

  console.log(
    `perf-13k multi-component: ${fx.personCount} persons ` +
      `(${fx.leftoverCount} unreachable from the focal), ` +
      `${layout.nodes.size} placed in ${ms.toFixed(1)} ms | ` +
      `packing off: ${withoutPacking.nodes.size} placed`
  );

  // The headline. Not "most of them", not "enough of them".
  expect(layout.nodes.size).toBe(fx.personCount);
  const missing = [...fx.indexes.personById.keys()].filter(
    (id) => !layout.nodes.has(id)
  );
  expect(missing).toEqual([]);
  expect(ms).toBeLessThan(600);

  // Negative control: without packing this fixture reproduces the
  // production bug, so the assertion above cannot be passing for a
  // trivial reason.
  expect(withoutPacking.nodes.size).toBe(fx.personCount - fx.leftoverCount);

  expect(layout.lint.brokenEdges).toEqual([]);
  expect(layout.lint.overlappingCards).toEqual([]);
  // Bus collisions are not asserted here for the same reason as above:
  // a depth-10 ahnentafel saturates the 12-lane band by construction.

  // Packing must never make the layout HARDER to fit than the connected
  // tree already is. This replaces an older "height never grows"
  // assertion, which encoded the strip-era contract: leftover blocks
  // went into one horizontal row, so the layout was allowed to be
  // arbitrarily wide as long as it stayed as tall as the connected tree,
  // and fitToScreen coped by fitting the height alone. That is exactly
  // what made "fit everyone" show a stripe of specks. Shelf packing
  // spends height to buy width back, so aspect is the honest invariant.
  //
  // Note this fixture cannot go below ~200:1 whatever the packer does:
  // its main layout is a depth-10 ahnentafel, 933k px wide and 2.8k
  // tall on its own, and 444 leftover people cannot offset that. What
  // is on trial here is that packing adds no width to it. The fixture
  // shaped like a REAL import — a small cone and hundreds of unlinked
  // families — is manyDisconnectedFamilies in shelf-packing.test.ts.
  const packedAspect = layout.bbox.w / layout.bbox.h;
  const connectedAspect = withoutPacking.bbox.w / withoutPacking.bbox.h;
  expect(packedAspect).toBeLessThanOrEqual(connectedAspect);

  // Width, unlike aspect, is no longer a strict ceiling. Packing now
  // tries to place each main-tied block ADJACENT to the specific card
  // it attaches to (component-packing.ts's occupancy search) instead of
  // always relocating it onto a shelf; a block only stays in the far
  // strip when that search fails. When the strip then blows past the
  // shelving trigger, `relocateSeamShelves` moves those stranded
  // main-tied blocks onto shelf rows below the main band, anchored at
  // their attachment's column — so their connectors become band-height
  // verticals instead of strip-length horizontals. Below the trigger
  // nothing moves and the strip stays as the search left it. This
  // fixture's main layout is an unrealistically dense full depth-10
  // ahnentafel with almost no free slots, so a large fraction of its 444
  // leftover people fail the search and stay in the strip, which the
  // OLD shelve-everything behaviour would have hidden. Bound the growth
  // by the true worst case instead: every leftover person becoming its
  // own single-card strip block (one SLOT_W card + one SLOT_W gap).
  const worstCaseStripSlack = fx.leftoverCount * SLOT.SLOT_W * 2;
  expect(layout.bbox.w).toBeLessThanOrEqual(
    withoutPacking.bbox.w + worstCaseStripSlack
  );
});
