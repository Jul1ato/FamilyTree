import { describe, expect, test } from "vitest";
import { computePedigreeLayoutV3 } from "../index";
import type { EdgeKind } from "../edge-routing";
import { computeLayoutMetrics, stableStringify } from "../layout-metrics";
import type { TreeIndexes } from "../../indexes";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
  cycle,
  childlessAncestorSibling,
  focalWithTwoSiblings,
  widePaternalSide,
  eightFamiliesOneGen,
} from "./fixtures";

// Milestone 0 — golden snapshots of the full-pipeline output
// (computePedigreeLayoutV3) for every synthetic fixture, under BOTH
// placement algorithms. The v4 blocks lock the legacy behavior
// byte-for-byte (they must never drift while v4 remains in-tree); the
// v5 blocks are the new goldens. Any coordinate, edge-count, lint, or
// metric drift fails the snapshot and must be reviewed deliberately
// (vitest -u).
//
// Every fixture designates its own focal id (fixtures.ts returns
// { indexes, focal }) — including the ones without an obvious "focal
// person" shape: cycle uses "A" and eightFamiliesOneGen uses "K0_0",
// both deterministic and baked into the fixture itself.

// Edge kinds in the canonical order for the `edges:` summary line.
const EDGE_KINDS: EdgeKind[] = [
  "bus",
  "trunk",
  "drop",
  "drop-bend",
  "couple",
  "partner-thin",
  "cross-gen",
  "long-bus-curve",
];

// Canonical multi-line block for one layout run:
//   <id> g=<gen> x=<x> y=<y>       (one line per node, sorted by id)
//   edges: bus=<n> trunk=<n> ... long-bus-curve=<n>
//   lint: broken=<n> overlaps=<n> busCollisions=<n>
//   metrics: <stable-stringified LayoutMetrics>
function layoutBlock(
  fx: { indexes: TreeIndexes; focal: string },
  placement: "v4" | "v5"
): string {
  const layout = computePedigreeLayoutV3(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
    placement,
  });

  const lines: string[] = [];
  for (const id of [...layout.nodes.keys()].sort()) {
    const n = layout.nodes.get(id)!;
    lines.push(`${id} g=${n.gen} x=${n.x} y=${n.y}`);
  }

  const kindCounts = new Map<EdgeKind, number>(
    EDGE_KINDS.map((k) => [k, 0])
  );
  for (const e of layout.edges) {
    kindCounts.set(e.kind, (kindCounts.get(e.kind) ?? 0) + 1);
  }
  lines.push(
    "edges: " + EDGE_KINDS.map((k) => `${k}=${kindCounts.get(k)}`).join(" ")
  );

  lines.push(
    `lint: broken=${layout.lint.brokenEdges.length} ` +
      `overlaps=${layout.lint.overlappingCards.length} ` +
      `busCollisions=${layout.lint.crossFamilyBusCollisions.length}`
  );

  const metrics = computeLayoutMetrics(layout.nodes, layout.edges, fx.indexes);
  lines.push(`metrics: ${stableStringify(metrics)}`);

  return lines.join("\n");
}

const FIXTURES: Array<
  [string, () => { indexes: TreeIndexes; focal: string }]
> = [
  ["nuclearFamily", nuclearFamily],
  ["threeGenPedigree", threeGenPedigree],
  ["cousins", cousins],
  ["deepPedigree", deepPedigree],
  ["cycle", cycle],
  ["childlessAncestorSibling", childlessAncestorSibling],
  ["focalWithTwoSiblings", focalWithTwoSiblings],
  ["widePaternalSide", widePaternalSide],
  ["eightFamiliesOneGen", eightFamiliesOneGen],
];

for (const placement of ["v4", "v5"] as const) {
  describe(`layout snapshots (${placement})`, () => {
    for (const [name, make] of FIXTURES) {
      test(name, () => {
        const fx = make();
        const first = layoutBlock(fx, placement);
        // Determinism guard: running the pipeline twice on the same
        // indexes must produce byte-identical output — catches hidden
        // state bleeding between runs. (It cannot catch Map-iteration-
        // order dependence: both runs share the same insertion order.
        // The committed snapshot is the guard for that — a different
        // machine/order would produce a snapshot mismatch.)
        const second = layoutBlock(fx, placement);
        expect(second).toBe(first);
        expect(first).toMatchSnapshot();
      });
    }
  });
}
