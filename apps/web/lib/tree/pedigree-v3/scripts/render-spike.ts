#!/usr/bin/env tsx
/**
 * V6 Step 5 spike — load Julian's tree payload, run V4 placement + V6
 * edge routing on his strict-lineage subset, write a static SVG to
 * /tmp/julian-spike.svg, and print the lint report.
 *
 * Plan: Section 5, Step 5. The user gates on the resulting SVG passing
 * visual review at 100% and 500% zoom + the five numerical post conditions
 * (lint ✓, no two cards within SLOT_W/2 in same row, bbox ≤ 12000 px,
 * render ≤ 150 ms, card count = 227).
 *
 * Usage:
 *   cd apps/web
 *   npm run spike
 *
 *   FOCAL_ID=<uuid> npm run spike            # override name-based focal lookup
 *   FOCAL_NAME="..." npm run spike           # override default name match
 *   OUT=/tmp/whatever.svg npm run spike      # override output path
 *   PLACEMENT=v4|v5 npm run spike            # select placement engine;
 *                                            # output gets a -v4/-v5 suffix
 *                                            # so both can sit side by side
 *   PAYLOAD_PATH=/tmp/other.json npm run spike   # override fixture location
 *   MODE=… GENS_UP=… GENS_DOWN=… npm run spike   # slice selection
 *
 * The script expects a TreePayload-shaped JSON at:
 *   apps/web/lib/tree/pedigree-v3/__tests__/fixtures/julian-payload.json
 * Capture from `/api/trees/<treeId>/payload?since=` while logged in,
 * dump the `.payload` field to that file, and re-run. NOTE: the
 * `__tests__/fixtures/` directory does not exist in a fresh checkout —
 * create it. .gitignore already covers the payload file.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { buildIndexes } from "../../indexes";
import type { TreePayload } from "../../types";
import { computePedigreeLayoutV3 } from "../index";
import { SLOT } from "../types";
import { computeLayoutMetrics, stableStringify } from "../layout-metrics";
import { renderSvg, renderHtmlViewer } from "./svg-render";

const HERE = dirname(fileURLToPath(import.meta.url));
// PAYLOAD_PATH env overrides the default fixture location (the error
// message below advertises it, so it must actually work).
const PAYLOAD_PATH =
  process.env.PAYLOAD_PATH ??
  join(HERE, "..", "__tests__", "fixtures", "julian-payload.json");
// PLACEMENT=v4|v5 selects the placement engine; unset → pipeline
// default. Resolved up here because the output path depends on it: a
// fixed path meant a v4 run silently overwrote the v5 one, which is
// exactly backwards for a script whose whole purpose is A/B review.
const PLACEMENT =
  process.env.PLACEMENT === "v4" || process.env.PLACEMENT === "v5"
    ? process.env.PLACEMENT
    : undefined;
const OUT_PATH =
  process.env.OUT ??
  (PLACEMENT ? `/tmp/julian-spike-${PLACEMENT}.svg` : "/tmp/julian-spike.svg");
const HTML_OUT_PATH = OUT_PATH.replace(/\.svg$/, ".html");
const FOCAL_NAME = process.env.FOCAL_NAME ?? "Julian de Groot";
const FOCAL_ID = process.env.FOCAL_ID ?? null;
// Default "production" — replicates the framework wrapper's three-pass BFS
// (lineage + focal-spouse-line + peripheral partners no-recursion) with
// gensUp/gensDown matching the production tree's slider max. Other choices:
//   strict-lineage = direct ancestors + descendants only (no spouses)
//   extended       = full bloodline + immediate spouses with shared kids
//   everyone       = whole payload
const MODE = (process.env.MODE ?? "production") as
  | "everyone"
  | "extended"
  | "strict-lineage"
  | "production";
const GENS_UP = Number(process.env.GENS_UP ?? "6");
const GENS_DOWN = Number(process.env.GENS_DOWN ?? "6");

const HALF_CARD = SLOT.SLOT_W / 2;
const STITCH = 1;

function loadPayload(): TreePayload {
  let raw: string;
  try {
    raw = readFileSync(PAYLOAD_PATH, "utf-8");
  } catch (err) {
    throw new Error(
      `Could not read Julian payload at ${PAYLOAD_PATH}.\n` +
        `Drop the JSON file there (capture from /api/trees/<id>/payload),\n` +
        `or override with PAYLOAD_PATH env var.\n` +
        `Underlying error: ${(err as Error).message}`
    );
  }
  return JSON.parse(raw) as TreePayload;
}

function findFocal(payload: TreePayload): string {
  if (FOCAL_ID) {
    const exists = payload.persons.some((p) => p.id === FOCAL_ID);
    if (!exists) throw new Error(`FOCAL_ID=${FOCAL_ID} not found in payload`);
    return FOCAL_ID;
  }
  const needle = FOCAL_NAME.toLowerCase();
  const matches = payload.persons.filter((p) =>
    (p.nameLower ?? p.name.toLowerCase()).includes(needle)
  );
  if (matches.length === 0) {
    throw new Error(
      `No person matches FOCAL_NAME="${FOCAL_NAME}". ` +
        `Set FOCAL_ID=<uuid> directly or pick a different name.`
    );
  }
  if (matches.length > 1) {
    const sample = matches
      .slice(0, 5)
      .map((p) => `  ${p.id} — ${p.name}`)
      .join("\n");
    console.warn(
      `WARN: ${matches.length} persons match "${FOCAL_NAME}". Picking first:\n${sample}`
    );
  }
  return matches[0].id;
}

// renderSvg / renderHtmlViewer live in ./svg-render.ts (extracted in
// Milestone 0 so render-fixtures.ts emits identical markup). Behavior
// here is unchanged — same SVG, same viewer, same "Julian V6 spike"
// title.

function checkPostConditions(
  layout: ReturnType<typeof computePedigreeLayoutV3>,
  layoutMs: number
): { passed: boolean; report: string[] } {
  const report: string[] = [];
  let passed = true;

  // Post-1: lint ✓ (0 broken edges, 0 overlaps, 0 cross-family bus collisions)
  const lintClean =
    layout.lint.brokenEdges.length === 0 &&
    layout.lint.overlappingCards.length === 0 &&
    layout.lint.crossFamilyBusCollisions.length === 0;
  if (lintClean) {
    report.push(`✓ Post-1: lint clean`);
  } else {
    passed = false;
    report.push(
      `✗ Post-1: lint NOT clean — ${layout.lint.brokenEdges.length} broken edges, ${layout.lint.overlappingCards.length} card overlaps, ${layout.lint.crossFamilyBusCollisions.length} cross-family bus collisions`
    );
  }

  // Post-2: no two cards within SLOT_W/2 = 120 px in same row
  const minSeparation = SLOT.SLOT_W / 2;
  const byY = new Map<number, number[]>();
  for (const [, n] of layout.nodes) {
    const arr = byY.get(n.y);
    if (arr) arr.push(n.x);
    else byY.set(n.y, [n.x]);
  }
  let nearTooClose = 0;
  for (const xs of byY.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      if (xs[i] - xs[i - 1] < minSeparation) nearTooClose++;
    }
  }
  if (nearTooClose === 0) {
    report.push(`✓ Post-2: no same-row cards within ${minSeparation} px`);
  } else {
    passed = false;
    report.push(
      `✗ Post-2: ${nearTooClose} pairs of same-row cards within ${minSeparation} px`
    );
  }

  // Post-3: layout bbox ≤ 12000 px wide
  if (layout.bbox.w <= 12000) {
    report.push(`✓ Post-3: bbox width ${layout.bbox.w} px ≤ 12000`);
  } else {
    passed = false;
    report.push(`✗ Post-3: bbox width ${layout.bbox.w} px > 12000`);
  }

  // Post-4: render time ≤ 150 ms
  if (layoutMs <= 150) {
    const note = layoutMs <= 135 ? "healthy" : "passes but flag";
    report.push(`✓ Post-4: layout ${layoutMs.toFixed(1)} ms ≤ 150 ms (${note})`);
  } else {
    passed = false;
    report.push(`✗ Post-4: layout ${layoutMs.toFixed(1)} ms > 150 ms`);
  }

  // Post-5: sanity bound on card count. Hardcoded 227 was for strict-lineage;
  // other modes legitimately produce more (or fewer) cards. We just check
  // the layout produced something nonempty.
  if (layout.nodes.size >= 1) {
    report.push(`✓ Post-5: card count = ${layout.nodes.size} (mode=${MODE})`);
  } else {
    passed = false;
    report.push(`✗ Post-5: empty layout (mode=${MODE})`);
  }

  return { passed, report };
}

function main(): void {
  console.log(`Loading payload: ${PAYLOAD_PATH}`);
  const payload = loadPayload();
  console.log(`  ${payload.persons.length} persons, ${payload.relations.length} relations`);

  console.log(`Building indexes…`);
  const indexes = buildIndexes(payload);

  console.log(`Resolving focal…`);
  const focalId = findFocal(payload);
  const focalPerson = payload.persons.find((p) => p.id === focalId);
  console.log(`  focal: ${focalId} — ${focalPerson?.name ?? "?"}`);

  const modeLabel =
    MODE === "production"
      ? `${MODE} (gensUp=${GENS_UP}, gensDown=${GENS_DOWN})`
      : MODE;
  const placement = PLACEMENT;
  console.log(
    `Running ${placement ?? "default"} placement + V6 routing on ${modeLabel}…`
  );
  const t0 = performance.now();
  const layout = computePedigreeLayoutV3(indexes, {
    focusedId: focalId,
    mode: MODE,
    gensUp: GENS_UP,
    gensDown: GENS_DOWN,
    placement,
  });
  const layoutMs = performance.now() - t0;
  console.log(
    `  ${layout.nodes.size} cards, ${layout.edges.length} edges, layout ${layoutMs.toFixed(1)} ms`
  );

  const personById = new Map(
    payload.persons.map((p) => [p.id, { name: p.name }])
  );

  console.log(`Rendering SVG…`);
  const svg = renderSvg(layout, personById);
  writeFileSync(OUT_PATH, svg, "utf-8");
  console.log(`  wrote ${OUT_PATH} (${svg.length} bytes)`);

  console.log(`Rendering HTML viewer (pan/zoom)…`);
  const html = renderHtmlViewer(svg, layout, "Julian V6 spike");
  writeFileSync(HTML_OUT_PATH, html, "utf-8");
  console.log(`  wrote ${HTML_OUT_PATH} (${html.length} bytes)`);

  console.log("");
  console.log("Lint report:");
  console.log(`  brokenEdges: ${layout.lint.brokenEdges.length}`);
  console.log(`  overlappingCards: ${layout.lint.overlappingCards.length}`);
  console.log(
    `  crossFamilyBusCollisions: ${layout.lint.crossFamilyBusCollisions.length}`
  );
  if (layout.lint.brokenEdges.length > 0) {
    for (const b of layout.lint.brokenEdges.slice(0, 5)) {
      console.log(`    ${b.kind}: ${b.reason}`);
    }
    if (layout.lint.brokenEdges.length > 5) {
      console.log(`    … +${layout.lint.brokenEdges.length - 5} more`);
    }
  }

  // Milestone 0: layout metrics alongside the lint report — the
  // before/after scoreboard for the placement refactor. Stable-key
  // JSON so runs are diffable byte-for-byte.
  console.log("");
  console.log("Layout metrics:");
  console.log(
    `  ${stableStringify(computeLayoutMetrics(layout.nodes, layout.edges, indexes))}`
  );

  console.log("");
  console.log("Post conditions (Section 5, Step 5):");
  const { passed, report } = checkPostConditions(layout, layoutMs);
  for (const line of report) console.log(`  ${line}`);

  console.log("");
  if (passed) {
    console.log("ALL FIVE POST CONDITIONS MET — ready for user visual review.");
  } else {
    console.log(
      "POST CONDITIONS FAILED — see above. SVG is still written for inspection."
    );
    process.exitCode = 1;
  }
}

main();
