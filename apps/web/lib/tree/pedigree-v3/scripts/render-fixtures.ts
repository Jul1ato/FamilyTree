#!/usr/bin/env tsx
/**
 * Milestone 0 — render EVERY synthetic fixture through the full
 * pipeline (computePedigreeLayoutV3, mode "everyone", the fixture's own
 * focal) to a static SVG + a self-contained pan/zoom HTML viewer, using
 * the same renderers as render-spike.ts (./svg-render.ts). Gives the
 * placement refactor a one-command visual before/after for all the
 * shapes the unit tests cover.
 *
 * Usage:
 *   cd apps/web
 *   npx tsx lib/tree/pedigree-v3/scripts/render-fixtures.ts
 *
 *   OUT_DIR=/somewhere npx tsx …    # output dir, default /tmp
 *   PLACEMENT=v5 npx tsx …          # reserved pass-through for the
 *                                   # placement refactor; ignored today
 *
 * Writes <OUT_DIR>/fixture-<name>.svg and <OUT_DIR>/fixture-<name>.html
 * per fixture, and prints each fixture's lint summary + metrics block.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { computePedigreeLayoutV3 } from "../index";
import { computeLayoutMetrics, stableStringify } from "../layout-metrics";
import { renderSvg, renderHtmlViewer } from "./svg-render";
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
} from "../__tests__/fixtures";

const OUT_DIR = process.env.OUT_DIR ?? "/tmp";
// Reserved: once the placement refactor lands, PLACEMENT will select
// which placement engine to run. Accepted-but-ignored today so existing
// invocations keep working when it starts meaning something.
const PLACEMENT = process.env.PLACEMENT ?? null;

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

function main(): void {
  if (PLACEMENT) {
    console.log(
      `PLACEMENT=${PLACEMENT} (reserved — current pipeline always used)`
    );
  }

  for (const [name, make] of FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
    });

    const svg = renderSvg(layout, fx.indexes.personById);
    const svgPath = join(OUT_DIR, `fixture-${name}.svg`);
    writeFileSync(svgPath, svg, "utf-8");

    const html = renderHtmlViewer(svg, layout, `fixture: ${name}`);
    const htmlPath = join(OUT_DIR, `fixture-${name}.html`);
    writeFileSync(htmlPath, html, "utf-8");

    const lint = layout.lint;
    const lintClean =
      lint.brokenEdges.length === 0 &&
      lint.overlappingCards.length === 0 &&
      lint.crossFamilyBusCollisions.length === 0;
    console.log(
      `${name}: ${layout.nodes.size} cards, ${layout.edges.length} edges, ` +
        `lint ${
          lintClean
            ? "clean"
            : `DIRTY (${lint.brokenEdges.length} broken, ${lint.overlappingCards.length} overlaps, ${lint.crossFamilyBusCollisions.length} bus collisions)`
        }`
    );
    console.log(`  ${svgPath}`);
    console.log(`  ${htmlPath}`);
    console.log(
      `  metrics: ${stableStringify(computeLayoutMetrics(layout.nodes, layout.edges, fx.indexes))}`
    );
  }
}

main();
