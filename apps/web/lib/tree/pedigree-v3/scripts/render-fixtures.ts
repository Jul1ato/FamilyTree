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
 *   PLACEMENT=v5 npx tsx …          # select placement engine; output
 *                                   # files get a -v4/-v5 suffix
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
// PLACEMENT=v4|v5 selects the placement engine; when set, output
// filenames get a -v4/-v5 suffix so both variants can sit side by
// side in OUT_DIR for before/after review. Unset → pipeline default,
// unsuffixed filenames.
const PLACEMENT =
  process.env.PLACEMENT === "v4" || process.env.PLACEMENT === "v5"
    ? process.env.PLACEMENT
    : null;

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
  if (PLACEMENT) console.log(`PLACEMENT=${PLACEMENT}`);
  const suffix = PLACEMENT ? `-${PLACEMENT}` : "";

  for (const [name, make] of FIXTURES) {
    const fx = make();
    const layout = computePedigreeLayoutV3(fx.indexes, {
      focusedId: fx.focal,
      mode: "everyone",
      placement: PLACEMENT ?? undefined,
    });

    const svg = renderSvg(layout, fx.indexes.personById);
    const svgPath = join(OUT_DIR, `fixture-${name}${suffix}.svg`);
    writeFileSync(svgPath, svg, "utf-8");

    const html = renderHtmlViewer(svg, layout, `fixture: ${name}${suffix}`);
    const htmlPath = join(OUT_DIR, `fixture-${name}${suffix}.html`);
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
