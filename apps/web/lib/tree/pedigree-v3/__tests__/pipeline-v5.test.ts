import { test, expect } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV5 } from "../placement-v5";
import { resolveCollisions } from "../collision-resolution";
import { computeLayoutMetrics } from "../layout-metrics";
import { SLOT } from "../types";
import { FIXTURE_REGISTRY, fixturePairsFor } from "./fixtures";

// Full-pipeline hardening for placement:"v5" (M4). The placement-v5
// suite checks the algorithm in isolation; this file proves the
// pipeline contract holds end-to-end: edge routing stays lint-clean,
// the belt-and-suspenders collision pass has nothing to do, and the
// layout-quality metrics never regress against V4's baseline.
//
// `cycle` is exempt everywhere here: its corrupted gen map stacks both
// cards on one slot under BOTH algorithms, by design relying on
// resolveCollisions (see placement-v5.test.ts).

const FIXTURES = fixturePairsFor("pipeline");

test("v5 pipeline: lint-clean on every fixture", () => {
  for (const [name, make] of FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    expect(
      layout.lint.brokenEdges,
      `${name}: broken edges`
    ).toEqual([]);
    expect(
      layout.lint.overlappingCards,
      `${name}: overlapping cards`
    ).toEqual([]);
    expect(
      layout.lint.crossFamilyBusCollisions,
      `${name}: cross-family bus collisions`
    ).toEqual([]);
  }
});

test("v5 pipeline: integer coordinates end-to-end", () => {
  for (const [name, make] of FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: "v5",
    });
    for (const [id, n] of layout.nodes) {
      expect(Number.isInteger(n.x), `${name}/${id}.x=${n.x}`).toBe(true);
      expect(Number.isInteger(n.y), `${name}/${id}.y=${n.y}`).toBe(true);
    }
  }
});

// The collision pass is a safety net; if it moves anything the solver
// violated its own non-overlap constraints. Running it as a canary
// turns the net into a bug detector.
test("v5 placement: resolveCollisions is a no-op (canary)", () => {
  for (const [name, make] of FIXTURES) {
    const fx = make();
    const allowed = new Set(fx.indexes.personById.keys());
    const gen = assignGenerations(fx.indexes, allowed, fx.focal);
    const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
    const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal);

    const before = new Map(
      Array.from(positions, ([id, p]) => [id, { ...p }])
    );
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

// The scoreboard: V5 exists to reduce parent-over-children
// misalignment. Mean misalignment must never exceed V4's, dead space
// may only grow by the justified-gap allowance, and drop-bend
// L-detours (the edge-routing coincidence canary) must not explode.
test("v5 metrics never regress against the v4 baseline", () => {
  for (const [name, make] of FIXTURES) {
    const fx = make();
    const run = (placement: "v4" | "v5") => {
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
      });
      return computeLayoutMetrics(layout.nodes, layout.edges, fx.indexes);
    };
    const v4 = run("v4");
    const v5 = run("v5");

    expect(
      v5.parentMisalignment.mean,
      `${name}: v5 mean misalignment ${v5.parentMisalignment.mean} vs v4 ${v4.parentMisalignment.mean}`
    ).toBeLessThanOrEqual(v4.parentMisalignment.mean + 1);

    expect(
      v5.deadSpace.total,
      `${name}: v5 dead space ${v5.deadSpace.total} vs v4 ${v4.deadSpace.total}`
    ).toBeLessThanOrEqual(v4.deadSpace.total + 4 * SLOT.SLOT_W);

    expect(
      v5.dropBendCount,
      `${name}: v5 drop-bends ${v5.dropBendCount} vs v4 ${v4.dropBendCount}`
    ).toBeLessThanOrEqual(v4.dropBendCount + 4);
  }
});

// Where V4 was measurably broken, V5 must be measurably better — not
// merely equal. These two fixtures carry the baseline numbers the M0
// snapshots locked in (cousins max=780, deepPedigree max=1820).
// Curated subset, not the whole registry: this asserts strict `<`, so a
// fixture only belongs here once V4 is known to be measurably wrong on
// it. Drawn from the registry by name so a rename can't silently drop a
// fixture out of the strictest test in the suite.
//
// The three V5.1 additions are the reproduced screenshot cases:
//   descendantWithSpouse          — Case A, couple midpoint half a slot
//                                   off its children
//   twoAdjacentDescendantFamilies — Case B, a neighbour's spouse
//                                   insertion dragging this family off
//   cousinSpouseInAncestorRow     — Case D, the cross-canvas bus
// Case D is only sound here because the fixture is designed dodge-free
// (asserted in placement-v5.test.ts): a dodge-bound cousin block cannot
// center, so it could tie V4 and the strict `<` would prove nothing.
//
// `secondMarriage` (Case C) is deliberately NOT here: V4 already gets
// the member order right, so its improvement is in the trunk, and the
// metric's blood-card fallback (layout-metrics.ts:101) muddies that
// comparison. Its exactness is asserted directly instead.
const STRICTLY_BEATS = [
  "cousins",
  "deepPedigree",
  "descendantWithSpouse",
  "twoAdjacentDescendantFamilies",
  "cousinSpouseInAncestorRow",
].map((name) => {
  const entry = FIXTURE_REGISTRY.find((f) => f.name === name);
  if (!entry) throw new Error(`unknown fixture in STRICTLY_BEATS: ${name}`);
  return [entry.name, entry.make] as const;
});

test("v5 strictly improves the known-bad fixtures", () => {
  for (const [name, make] of STRICTLY_BEATS) {
    const fx = make();
    const run = (placement: "v4" | "v5") => {
      const layout = computePedigreeLayoutV3(fx.indexes, {
        focusedId: fx.focal,
        mode: "everyone",
        placement,
      });
      return computeLayoutMetrics(layout.nodes, layout.edges, fx.indexes);
    };
    const v4 = run("v4");
    const v5 = run("v5");
    expect(
      v5.parentMisalignment.max,
      `${name}: v5 max misalignment ${v5.parentMisalignment.max} should beat v4's ${v4.parentMisalignment.max}`
    ).toBeLessThan(v4.parentMisalignment.max);
  }
});
