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
 *
 * The script expects a TreePayload-shaped JSON at:
 *   apps/web/lib/tree/pedigree-v3/__tests__/fixtures/julian-payload.json
 * Capture from `/api/trees/<treeId>/payload?since=` while logged in,
 * dump the `.payload` field to that file, and re-run.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { buildIndexes } from "../../indexes";
import type { TreePayload } from "../../types";
import { computePedigreeLayoutV3 } from "../index";
import { longBusCurvePath } from "../edge-routing";
import { SLOT } from "../types";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAYLOAD_PATH = join(
  HERE,
  "..",
  "__tests__",
  "fixtures",
  "julian-payload.json"
);
const OUT_PATH = process.env.OUT ?? "/tmp/julian-spike.svg";
const FOCAL_NAME = process.env.FOCAL_NAME ?? "Julian de Groot";
const FOCAL_ID = process.env.FOCAL_ID ?? null;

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

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSvg(
  layout: ReturnType<typeof computePedigreeLayoutV3>,
  personById: Map<string, { name: string }>
): string {
  const padding = 80;
  const minX = layout.bbox.x - padding;
  const minY = layout.bbox.y - padding;
  const width = layout.bbox.w + 2 * padding + SLOT.SLOT_W;
  const height = layout.bbox.h + 2 * padding + SLOT.CARD_H;

  const buckets: Record<string, string[]> = {
    trunk: [],
    bus: [],
    drop: [],
    "long-bus-curve": [],
    couple: [],
    "partner-thin": [],
    "cross-gen": [],
  };
  for (const e of layout.edges) {
    const p = e.points;
    if (e.kind === "long-bus-curve") {
      buckets[e.kind].push(longBusCurvePath(p[0], p[1], p[2], p[3]));
    } else {
      buckets[e.kind]?.push(`M${p[0]} ${p[1]} L${p[2]} ${p[3]}`);
    }
  }

  // Color/style per kind matches the (planned) Step 6 debug-page rendering.
  const STYLE: Record<string, string> = {
    trunk: 'stroke="#94a3b8" stroke-width="1.5"',
    bus: 'stroke="#94a3b8" stroke-width="1.5"',
    drop: 'stroke="#94a3b8" stroke-width="1.5"',
    "long-bus-curve": 'stroke="#94a3b8" stroke-width="1.5" fill="none"',
    couple: 'stroke="#94a3b8" stroke-width="1.5"',
    "partner-thin":
      'stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 3"',
    "cross-gen":
      'stroke="#cbd5e1" stroke-width="1" stroke-dasharray="2 4"',
  };

  const edgePaths = Object.entries(buckets)
    .filter(([, segs]) => segs.length > 0)
    .map(
      ([kind, segs]) =>
        `<path d="${segs.join(" ")}" fill="none" ${STYLE[kind]} />`
    )
    .join("\n  ");

  const cards: string[] = [];
  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  for (const [id, n] of layout.nodes) {
    const cardLeft = n.x + slotPad;
    const person = personById.get(id);
    const name = person?.name ?? "(unnamed)";
    cards.push(
      `<g transform="translate(${cardLeft} ${n.y})">` +
        `<rect width="${SLOT.CARD_W}" height="${SLOT.CARD_H}" rx="6" ` +
        `fill="white" stroke="#475569" stroke-width="1" />` +
        `<text x="${SLOT.CARD_W / 2}" y="${SLOT.CARD_H / 2 + 4}" ` +
        `font-family="system-ui, sans-serif" font-size="11" ` +
        `text-anchor="middle" fill="#0f172a">${escapeXml(name)}</text>` +
        `</g>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     viewBox="${minX} ${minY} ${width} ${height}"
     width="${width}" height="${height}"
     shape-rendering="crispEdges">
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#f8fafc" />
  ${edgePaths}
  ${cards.join("\n  ")}
</svg>
`;
}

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

  // Post-5: card count = 227 (Julian's strict-lineage)
  if (layout.nodes.size === 227) {
    report.push(`✓ Post-5: card count = 227`);
  } else {
    passed = false;
    report.push(
      `✗ Post-5: card count = ${layout.nodes.size} (expected 227 for Julian's strict-lineage)`
    );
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

  console.log(`Running V4 placement + V6 routing on strict-lineage…`);
  const t0 = performance.now();
  const layout = computePedigreeLayoutV3(indexes, {
    focusedId: focalId,
    mode: "strict-lineage",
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
