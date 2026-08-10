import { describe, test, expect } from "vitest";
import { computePedigreeLayoutV3, type FilterMode } from "../index";
import { routeEdges } from "../edge-routing";
import {
  FAR_COUPLE_SPAN_X,
  COMPONENT_GAP_X,
  MAX_PACK_SEARCH_STEPS,
  RowOccupancy,
  findNearestFreeDx,
  placeLeftoverComponents,
} from "../component-packing";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV5 } from "../placement-v5";
import { resolveCollisions } from "../collision-resolution";
import { SLOT } from "../types";
import type { TreeIndexes } from "../../indexes";
import {
  FIXTURE_REGISTRY,
  fixturePairsFor,
  disconnectedBranches,
  eightFamiliesOneGen,
  inLawFamily,
  inLawBesideManyFreeFamilies,
  manyDisconnectedCouplesPastPassCap,
  marriageChain,
  splitParentsAcrossBlocks,
  twoInLawBlocksAdjacentSpouses,
} from "./fixtures";

// Leftover-component packing — the "Everyone in the tree" completeness
// pass. See component-packing.ts for the algorithm and why it is needed.
//
// The headline claim, and the reason the whole pass exists:
//   in "everyone" mode, layout.nodes.size === indexes.personById.size.
// Before this pass, a 13k-person tree rendered 972 people.

const PACKING_FIXTURES: Array<[string, () => { indexes: TreeIndexes; focal: string }]> =
  [
    ["disconnectedBranches", disconnectedBranches],
    ["inLawFamily", inLawFamily],
    ["marriageChain", marriageChain],
    ["splitParentsAcrossBlocks", splitParentsAcrossBlocks],
  ];

const ENGINES = ["v4", "v5"] as const;

// ── Freeze guard ─────────────────────────────────────────────────────
// The guarantee that keeps every pre-existing golden snapshot frozen:
// on a fixture whose people are all reachable from its focal, the
// packing pass has literally nothing to do. If someone widens the
// classifier or narrows a placer and a fixture starts leaving people
// behind, this fails LOUDLY here rather than quietly re-baselining a
// snapshot.
test("freeze guard: packing is a no-op wherever the main pass is complete", () => {
  for (const [name, make] of fixturePairsFor("packingNoop")) {
    const fx = make();
    for (const placement of ENGINES) {
      const on = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
        packing: "on",
      });
      const off = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
        packing: "off",
      });
      expect(on.nodes.size, `${name}/${placement}: node count`).toBe(
        off.nodes.size
      );
      for (const [id, n] of on.nodes) {
        const o = off.nodes.get(id)!;
        expect(o, `${name}/${placement}: ${id} placed with packing off`).
          toBeDefined();
        expect(
          `${n.x},${n.y},${n.gen}`,
          `${name}/${placement}: ${id} moved`
        ).toBe(`${o.x},${o.y},${o.gen}`);
      }
      expect(on.edges.length, `${name}/${placement}: edge count`).toBe(
        off.edges.length
      );
    }
  }
});

// ── The headline ─────────────────────────────────────────────────────
test('everyone mode places every person, on every fixture', () => {
  for (const { name, make } of FIXTURE_REGISTRY) {
    const fx = make();
    for (const placement of ENGINES) {
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
      });
      expect(layout.nodes.size, `${name}/${placement}`).toBe(
        fx.indexes.personById.size
      );
    }
  }
});

test("everyone mode places every person on the packing fixtures too", () => {
  for (const [name, make] of PACKING_FIXTURES) {
    const fx = make();
    for (const placement of ENGINES) {
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
      });
      const missing = [...fx.indexes.personById.keys()].filter(
        (id) => !layout.nodes.has(id)
      );
      expect(missing, `${name}/${placement}: unplaced people`).toEqual([]);
    }
  }
});

// The negative control. Without this, the test above could be passing
// because the fixtures are trivially connected rather than because
// packing works.
test("negative control: packing=off still drops the unreachable people", () => {
  for (const [name, make] of PACKING_FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
      packing: "off",
    });
    expect(
      layout.nodes.size,
      `${name}: packing=off must reproduce the old incompleteness`
    ).toBeLessThan(fx.indexes.personById.size);
  }
});

// ── Geometry ─────────────────────────────────────────────────────────
describe("packed blocks keep the layout's invariants", () => {
  for (const [name, make] of PACKING_FIXTURES) {
    for (const placement of ENGINES) {
      test(`${name} (${placement})`, () => {
        const fx = make();
        const layout = computePedigreeLayoutV3(fx.indexes, {
          focusedId: fx.focal,
          mode: "everyone",
          placement,
        });

        expect(layout.lint.brokenEdges, "broken edges").toEqual([]);
        expect(layout.lint.overlappingCards, "overlapping cards").toEqual([]);
        expect(
          layout.lint.crossFamilyBusCollisions,
          "cross-family bus collisions"
        ).toEqual([]);

        for (const [id, n] of layout.nodes) {
          expect(Number.isInteger(n.x), `${id}.x=${n.x} integer`).toBe(true);
          expect(Number.isInteger(n.y), `${id}.y=${n.y} integer`).toBe(true);
          // Packed blocks are translated by a whole number of rows, so
          // they stay on the row grid — this is the assertion that would
          // fail if the y-offset were ever derived from generations
          // instead of from placed coordinates.
          expect(
            Math.abs(n.y % SLOT.ROW_H),
            `${id}.y=${n.y} on the row grid`
          ).toBe(0);
          expect(
            Math.abs(n.x % (SLOT.SLOT_W / 2)),
            `${id}.x=${n.x} on the half-slot grid`
          ).toBe(0);
        }

        // gen must agree with y everywhere, main cone and packed blocks
        // alike: the whole layout has to share one row coordinate
        // system or the generation count is meaningless.
        const rows = new Map<number, number>();
        for (const [id, n] of layout.nodes) {
          const seen = rows.get(n.gen);
          if (seen === undefined) rows.set(n.gen, n.y);
          else expect(n.y, `${id}: gen ${n.gen} maps to two different y`).toBe(seen);
        }
      });
    }
  }
});

test("determinism: packing produces identical layouts across runs", () => {
  for (const [name, make] of PACKING_FIXTURES) {
    const serialize = () => {
      const fx = make();
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement: "v5",
      });
      return [...layout.nodes.keys()]
        .sort()
        .map((id) => {
          const n = layout.nodes.get(id)!;
          return `${id}:${n.x},${n.y},${n.gen}`;
        })
        .join("|");
    };
    expect(serialize(), `${name}`).toBe(serialize());
  }
});

// ── Attachment semantics ─────────────────────────────────────────────
test("in-law parents land exactly one row above their placed child", () => {
  const fx = inLawFamily();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });
  const sp = layout.nodes.get("SP")!;
  const spp1 = layout.nodes.get("SPP1")!;
  const spp2 = layout.nodes.get("SPP2")!;
  expect(spp1.y).toBe(sp.y - SLOT.ROW_H);
  expect(spp2.y).toBe(sp.y - SLOT.ROW_H);
  expect(spp1.gen).toBe(sp.gen - 1);
  // The spouse's sibling is one generation below their own parents, and
  // therefore level with the spouse — even though nothing in the main
  // layout knows they exist.
  expect(layout.nodes.get("Sib")!.y).toBe(sp.y);
  expect(layout.nodes.get("Nep")!.y).toBe(sp.y + SLOT.ROW_H);
});

test("the focal's spouse's other family lands level with the spouse", () => {
  const fx = splitParentsAcrossBlocks();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });
  const s = layout.nodes.get("S")!;
  expect(layout.nodes.get("T")!.y).toBe(s.y);
  expect(layout.nodes.get("C")!.y).toBe(s.y + SLOT.ROW_H);
});

test("a marriage chain resolves across multiple packing passes", () => {
  // M1–M2 come out of the main pass, M3+M4 out of the first packing
  // pass, M5 out of the residual re-split. All five end up on one row.
  const fx = marriageChain();
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement: "v5",
  });
  expect(layout.nodes.size).toBe(5);
  const ys = ["M1", "M2", "M3", "M4", "M5"].map(
    (id) => layout.nodes.get(id)!.y
  );
  expect(new Set(ys).size, "all five on one row").toBe(1);
});

// The canary in pipeline-v5.test.ts calls placeV5 directly, so it never
// sees a packed position. This is the same claim for the packing pass:
// each block is collision-resolved locally and then placed in free
// space, so the pipeline's global pass — which pushes a colliding card
// AND everything right of it in the row, and would therefore shear a
// whole neighbouring block sideways — must find nothing to do.
test("global resolveCollisions is a no-op after packing (canary)", () => {
  const cases: Array<[string, () => { indexes: TreeIndexes; focal: string }]> = [
    ...PACKING_FIXTURES,
    ["eightFamiliesOneGen", eightFamiliesOneGen],
  ];
  for (const [name, make] of cases) {
    const fx = make();
    const allowed = new Set(fx.indexes.personById.keys());
    const gen = assignGenerations(fx.indexes, allowed, fx.focal);
    const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
    const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal);
    const { placedCount } = placeLeftoverComponents(
      fx.indexes,
      allowed,
      gen,
      positions,
      "v5"
    );
    expect(placedCount, `${name}: fixture has no leftover to pack`).
      toBeGreaterThan(0);

    const before = new Map(Array.from(positions, ([id, p]) => [id, { ...p }]));
    const coupledPairs = new Set<string>();
    for (const [a, partners] of fx.indexes.partnersOf) {
      for (const b of partners) {
        if (!positions.has(a) || !positions.has(b)) continue;
        coupledPairs.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
    }
    resolveCollisions(positions, coupledPairs);
    for (const [id, p] of positions) {
      const b = before.get(id)!;
      expect(p.x, `${name}/${id}: collision pass moved x`).toBe(b.x);
      expect(p.y, `${name}/${id}: collision pass moved y`).toBe(b.y);
    }
  }
});

test("blocks are separated by at least one slot", () => {
  for (const [name, make] of PACKING_FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const byRow = new Map<number, number[]>();
    for (const n of layout.nodes.values()) {
      const arr = byRow.get(n.y);
      if (arr) arr.push(n.x);
      else byRow.set(n.y, [n.x]);
    }
    for (const [y, xs] of byRow) {
      xs.sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        expect(
          xs[i] - xs[i - 1],
          `${name}: row ${y} has cards ${xs[i - 1]} and ${xs[i]} closer than a slot`
        ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
      }
    }
  }
});

// ── Pass cap ─────────────────────────────────────────────────────────
// Regression for the bug in the "everyone" screenshot: a flat
// `MAX_PASSES = 1000` diverted every component still queued past pass
// 1000 into the "no relations" grid, unconnected — and since components
// are processed largest-first, that was always the small couples at the
// end of the queue, not people who actually had no relations. The cap
// must scale with the input (see the comment above `maxPasses` in
// component-packing.ts) so a tree this size — real trees are bigger —
// still resolves every component through the normal adjacency/strip
// path.
test("a leftover queue past the old flat pass cap still connects everyone", () => {
  const fx = manyDisconnectedCouplesPastPassCap();
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed, fx.focal);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal);
  const result = placeLeftoverComponents(fx.indexes, allowed, gen, positions, "v5");

  // Proves the fixture actually crosses the old cap — guards against the
  // fixture silently shrinking below the regression threshold.
  expect(result.passes).toBeGreaterThan(1000);

  // The regression assertion: nobody with a real partner ends up in the
  // relation-less grid just because the queue was long.
  expect(result.gridCount).toBe(0);
  expect(result.componentCount).toBe(fx.coupleCount);

  // Completeness: every person placed, with no overlaps.
  expect(positions.size).toBe(fx.personCount);
  const byRow = new Map<number, number[]>();
  for (const p of positions.values()) {
    const arr = byRow.get(p.y);
    if (arr) arr.push(p.x);
    else byRow.set(p.y, [p.x]);
  }
  for (const [y, xs] of byRow) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(
        xs[i] - xs[i - 1],
        `row ${y} has cards ${xs[i - 1]} and ${xs[i]} closer than a slot`
      ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }

  // Every couple stayed adjacent — same row, one slot apart.
  for (let i = 0; i < fx.coupleCount; i++) {
    const a = positions.get(`Y${i}A`)!;
    const b = positions.get(`Y${i}B`)!;
    expect(a.y, `Y${i}: partners on different rows`).toBe(b.y);
    expect(Math.abs(a.x - b.x), `Y${i}: partners not adjacent`).toBe(
      SLOT.SLOT_W
    );
  }
});

// ── Mode gate ────────────────────────────────────────────────────────
test("packing only affects everyone mode", () => {
  const modes: FilterMode[] = ["production", "extended", "strict-lineage"];
  for (const [name, make] of PACKING_FIXTURES) {
    for (const mode of modes) {
      const fx = make();
      const on = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode,
        placement: "v5",
        packing: "on",
      });
      const off = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode,
        placement: "v5",
        packing: "off",
      });
      expect([...on.nodes.keys()].sort(), `${name}/${mode}`).toEqual(
        [...off.nodes.keys()].sort()
      );
    }
  }
});

// ── Edge-routing span guard ──────────────────────────────────────────
// Tested directly against routeEdges with hand-placed cards, because the
// exact geometry matters and coaxing a fixture into producing it would
// make the test about the fixture instead of about the guard.
describe("routeEdges maxCoupleSpanX", () => {
  // Two parents on the same row, absurdly far apart, with one child
  // sitting next to the right-hand parent — the shape a couple split
  // across two packed blocks produces.
  const FAR = 40_000;
  const positions = new Map<string, { x: number; y: number }>([
    ["left", { x: 0, y: 0 }],
    ["right", { x: FAR, y: 0 }],
    ["kid", { x: FAR, y: SLOT.ROW_H }],
  ]);
  const indexes = {
    personById: new Map(),
    parentsOf: new Map([["kid", ["left", "right"]]]),
    childrenOf: new Map([
      ["left", ["kid"]],
      ["right", ["kid"]],
    ]),
    partnersOf: new Map([
      ["left", ["right"]],
      ["right", ["left"]],
    ]),
    partnerMarriage: new Map(),
  } as unknown as TreeIndexes;

  test("default is unguarded — every existing caller is unaffected", () => {
    const edges = routeEdges(indexes, positions);
    const couple = edges.filter((e) => e.kind === "couple");
    expect(couple.length, "couple connector emitted").toBe(1);
    // Trunk at the midpoint of the two parents: 20,130 px from either.
    const trunk = edges.find((e) => e.kind === "trunk")!;
    expect(trunk.points[0]).toBe(FAR / 2 + SLOT.SLOT_W / 2);
  });

  test("a couple wider than the threshold gets no connector", () => {
    const edges = routeEdges(indexes, positions, {
      maxCoupleSpanX: FAR_COUPLE_SPAN_X,
    });
    expect(edges.filter((e) => e.kind === "couple")).toEqual([]);
  });

  test("a family whose parents straddle blocks re-routes to one parent", () => {
    const edges = routeEdges(indexes, positions, {
      maxCoupleSpanX: FAR_COUPLE_SPAN_X,
    });
    const trunk = edges.find((e) => e.kind === "trunk")!;
    // Anchored on `right`, the parent nearest the child — NOT on the
    // midpoint, which is 20,000 px of empty canvas away from both.
    expect(trunk.points[0]).toBe(FAR + SLOT.SLOT_W / 2);
    // …and the child still terminates in exactly one drop.
    expect(edges.filter((e) => e.kind === "drop").length).toBe(1);
  });

  test("an ordinary adjacent couple is untouched by the guard", () => {
    const near = new Map<string, { x: number; y: number }>([
      ["left", { x: 0, y: 0 }],
      ["right", { x: SLOT.SLOT_W, y: 0 }],
      ["kid", { x: SLOT.SLOT_W / 2, y: SLOT.ROW_H }],
    ]);
    const guarded = routeEdges(indexes, near, {
      maxCoupleSpanX: FAR_COUPLE_SPAN_X,
    });
    const plain = routeEdges(indexes, near);
    expect(JSON.stringify(guarded)).toBe(JSON.stringify(plain));
  });

  test("the threshold is bounded on both sides by real geometry", () => {
    // Lower bound — the guard must never be STRICTER than the
    // long-distance cutoff its sibling partner branches already use
    // (2 slots), or a couple would lose its connector in cases where a
    // partner-thin line would still have been drawn.
    expect(FAR_COUPLE_SPAN_X).toBeGreaterThan(SLOT.SLOT_W * 2);
    // It also has to clear the widest legitimate WITHIN-block couple.
    // Couples sharing a child are normally exactly adjacent, but a
    // multi-marriage cluster pushes the outer spouse out by a slot per
    // extra marriage (see the `thirdMarriage` atomicity exclusion), so
    // leave room for a large cluster.
    expect(FAR_COUPLE_SPAN_X).toBeGreaterThanOrEqual(SLOT.SLOT_W * 4);
    // Upper bound — a couple must never be cut for merely spanning one
    // inter-block gap. Below COMPONENT_GAP_X the guard would fire on
    // pairs separated by nothing but empty canvas, where the connector
    // crosses no cards and is the only thing showing the marriage.
    expect(FAR_COUPLE_SPAN_X).toBeGreaterThanOrEqual(COMPONENT_GAP_X);
  });
});

// ── Attachment-adjacent packing ─────────────────────────────────────
// The fix this whole pass exists for: a packed block that has somewhere
// to attach lands NEXT TO that attachment (occupancy search in
// component-packing.ts) instead of always three slots past the entire
// main layout. That is what keeps the connector under edge-routing's
// distance guards (partner-thin/cross-gen suppress past 2 slots) and
// what keeps parent-child buses short instead of running into the void.
describe("attachment-adjacent packing", () => {
  test("a marriage chain lands column-adjacent, and every link is drawn", () => {
    const fx = marriageChain();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const xs = ["M1", "M2", "M3", "M4", "M5"].map(
      (id) => layout.nodes.get(id)!.x
    );
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1], `M${i}-M${i + 1} gap`).toBe(SLOT.SLOT_W);
    }
    // Regression for the reported bug: before adjacency packing, M3-M4
    // and M4-M5 landed a full strip apart and their marriage lines were
    // silently suppressed by edge-routing's distance guard.
    const partnerThin = layout.edges.filter((e) => e.kind === "partner-thin");
    expect(partnerThin.length).toBe(4);
  });

  test("an in-law block sits beside the spouse it married into, not a strip away", () => {
    const fx = inLawFamily();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const sp = layout.nodes.get("SP")!;
    for (const id of ["SPP1", "SPP2", "Sib", "Nep"]) {
      const n = layout.nodes.get(id)!;
      expect(
        Math.abs(n.x - sp.x),
        `${id}.x=${n.x} within adjacency range of SP.x=${sp.x}`
      ).toBeLessThanOrEqual(SLOT.SLOT_W * 2);
    }
  });

  test("a family split across blocks stays close enough for the couple connector to draw", () => {
    const fx = splitParentsAcrossBlocks();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    const s = layout.nodes.get("S")!;
    const t = layout.nodes.get("T")!;
    expect(Math.abs(t.x - s.x)).toBeLessThanOrEqual(SLOT.SLOT_W * 2);
    expect(layout.edges.filter((e) => e.kind === "couple").length).toBe(1);
  });

  test("two blocks contending for the same neighbourhood both land beside their spouse, not overlapping", () => {
    const fx = twoInLawBlocksAdjacentSpouses();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    expect(layout.lint.overlappingCards).toEqual([]);

    const sp1 = layout.nodes.get("SP1")!;
    const sp2 = layout.nodes.get("SP2")!;
    const searchRangePx = MAX_PACK_SEARCH_STEPS * (SLOT.SLOT_W / 2);
    for (const [id, spouse] of [
      ["SPP1A", sp1],
      ["SPP1B", sp1],
      ["SPP2A", sp2],
      ["SPP2B", sp2],
    ] as const) {
      const n = layout.nodes.get(id)!;
      // Neither block gave up and jumped to the far strip: both stayed
      // within the search radius of the spouse they attach to.
      expect(
        Math.abs(n.x - spouse.x),
        `${id}.x=${n.x} near ${spouse === sp1 ? "SP1" : "SP2"}.x=${spouse.x}`
      ).toBeLessThanOrEqual(searchRangePx);
    }
    // Both marriages are still one row above their respective spouse —
    // the search only ever moves a block horizontally.
    expect(layout.nodes.get("SPP1A")!.y).toBe(sp1.y - SLOT.ROW_H);
    expect(layout.nodes.get("SPP2A")!.y).toBe(sp2.y - SLOT.ROW_H);
  });
});

// ── Shelving is exempt for main-tied blocks ─────────────────────────
describe("shelving never moves a main-tied block", () => {
  test("an in-law block stays put even when unrelated free families trigger shelving", () => {
    const fx = inLawBesideManyFreeFamilies();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    expect(layout.nodes.size).toBe(
      5 /* F, SP, SPP1, SPP2, Sib */ + 2 /* Nep, GNep */ +
        fx.familyCount * 4
    );
    expect(layout.lint.overlappingCards).toEqual([]);
    expect(layout.lint.brokenEdges).toEqual([]);

    const sp = layout.nodes.get("SP")!;
    for (const id of fx.inLawIds) {
      const n = layout.nodes.get(id)!;
      expect(
        Math.abs(n.x - sp.x),
        `${id} stayed adjacent to SP instead of moving to a shelf`
      ).toBeLessThanOrEqual(SLOT.SLOT_W * 2);
    }
    // The main-tied chain still descends row by row: Sib level with SP,
    // Nep one row below, GNep one row below that — exactly what a
    // shelf relocation (which moves blocks as rigid bodies onto a
    // shared shelf row) would have destroyed.
    expect(layout.nodes.get("Sib")!.y).toBe(sp.y);
    expect(layout.nodes.get("Nep")!.y).toBe(sp.y + SLOT.ROW_H);
    expect(layout.nodes.get("GNep")!.y).toBe(sp.y + SLOT.ROW_H * 2);

    // The free families DID trigger shelving (this fixture exists to
    // force that) — otherwise the assertions above would be vacuous,
    // true only because shelving never fired at all.
    const freeY = layout.nodes.get("Y0P1")!.y;
    const aspectWithoutShelfCheck = layout.bbox.w / layout.bbox.h;
    expect(
      aspectWithoutShelfCheck,
      "free families were wrapped into shelves, not one wide strip"
    ).toBeLessThan(20);

    // The shelf's own starting row clears the main-tied block's true
    // bottom (GNep, two rows below SP) rather than the pre-fix formula
    // (mainMaxY from the ORIGINAL main layout only, i.e. SP's row),
    // which would have put the first shelf row on top of GNep.
    const gNepY = layout.nodes.get("GNep")!.y;
    expect(freeY).toBeGreaterThan(gNepY);
  });
});

// ── Pure search-helper units ─────────────────────────────────────────
describe("findNearestFreeDx / RowOccupancy", () => {
  test("returns the desired dx untouched when nothing is in the way", () => {
    const occ = new RowOccupancy();
    const localPos = new Map([["a", { x: 0, y: 0 }]]);
    expect(findNearestFreeDx(localPos, 0, 500, occ)).toBe(500);
  });

  test("steps away in half-slot increments when the desired slot is occupied", () => {
    const occ = new RowOccupancy();
    occ.addCard(500, 0);
    const localPos = new Map([["a", { x: 0, y: 0 }]]);
    const found = findNearestFreeDx(localPos, 0, 500, occ)!;
    expect(found).not.toBeNull();
    // Whatever it found is a free slot at least SLOT_W from the
    // occupied card, and a whole number of half-slot steps from dx0.
    expect(Math.abs(found - 500)).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    expect((found - 500) % (SLOT.SLOT_W / 2)).toBe(0);
    expect(occ.isFree(found, 0)).toBe(true);
  });

  test("right-first: a card centered on dx0 leaves +SLOT_W and -SLOT_W equally free, and +SLOT_W wins", () => {
    const occ = new RowOccupancy();
    occ.addCard(0, 0); // sits exactly at dx0, blocking every step closer than a full slot on both sides
    const localPos = new Map([["a", { x: 0, y: 0 }]]);
    const found = findNearestFreeDx(localPos, 0, 0, occ);
    expect(found).toBe(SLOT.SLOT_W);
  });

  test("checks every member of the block, not just the one that requested the slot", () => {
    const occ = new RowOccupancy();
    // Occupies exactly where the SECOND member would land at dx0, even
    // though the first member's own target row is entirely clear.
    occ.addCard(0, SLOT.ROW_H);
    const localPos = new Map([
      ["a", { x: 0, y: 0 }],
      ["b", { x: 0, y: SLOT.ROW_H }],
    ]);
    const found = findNearestFreeDx(localPos, 0, 0, occ)!;
    expect(found).not.toBe(0);
    expect(occ.isFree(found, 0)).toBe(true);
    expect(occ.isFree(found, SLOT.ROW_H)).toBe(true);
  });

  test("gives up and returns null once the search radius is exhausted", () => {
    const occ = new RowOccupancy();
    // Pack the entire row solid across the whole search radius (and a
    // margin beyond it) so every candidate dx collides.
    const span = MAX_PACK_SEARCH_STEPS * (SLOT.SLOT_W / 2) + SLOT.SLOT_W * 4;
    for (let x = -span; x <= span; x += SLOT.SLOT_W) occ.addCard(x, 0);
    const localPos = new Map([["a", { x: 0, y: 0 }]]);
    expect(findNearestFreeDx(localPos, 0, 0, occ)).toBeNull();
  });

  test("RowOccupancy.isFree mirrors resolveCollisions' exact non-overlap criterion", () => {
    const occ = new RowOccupancy();
    occ.addCard(0, 0);
    // Exactly SLOT_W away is free (matches resolveCollisions' `cur.x <
    // prev.x + SLOT_W` — equal is not a violation); anything closer is
    // not.
    expect(occ.isFree(SLOT.SLOT_W, 0)).toBe(true);
    expect(occ.isFree(SLOT.SLOT_W - 1, 0)).toBe(false);
    expect(occ.isFree(-SLOT.SLOT_W, 0)).toBe(true);
    expect(occ.isFree(-SLOT.SLOT_W + 1, 0)).toBe(false);
    // A different row is never blocked by this row's cards.
    expect(occ.isFree(0, SLOT.ROW_H)).toBe(true);
  });
});
