import { describe, test, expect } from "vitest";
import { computePedigreeLayoutV3, type FilterMode } from "../index";
import { routeEdges } from "../edge-routing";
import {
  FAR_COUPLE_SPAN_X,
  COMPONENT_GAP_X,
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
  marriageChain,
  splitParentsAcrossBlocks,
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
