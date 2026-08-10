#!/usr/bin/env tsx
/**
 * Viewer cull/void audit — verification harness for
 * /Users/juliandegroot/.claude/plans/can-we-make-fit-delightful-harbor.md.
 *
 * Answers, with zero speculation, against a real captured tree:
 *   A. does the worker-built grid ever disagree with the layout it was
 *      built from? (a true cull bug — a node that exists but the grid
 *      can't find)
 *   B. does every node land inside the normalized bbox?
 *   C. sweeping viewports across the whole canvas at several zoom
 *      levels: does the grid ever return different candidates than an
 *      independent full scan? How much of the canvas is void (zero
 *      people), and how much of that void is crossed by edge ink (the
 *      "lines but no cards" experience)? How often does Julian's exact
 *      report reproduce (empty+lined at 0.55, populated two notches out
 *      at 0.24, same center)?
 *   D. width attribution: how much of the "everyone" bbox is the main
 *      focal-anchored cone vs. leftover-component packing?
 *   E. edge-through-card: do long-distance connectors (long-bus-curve,
 *      cross-gen) visually cross card rects away from their own
 *      endpoints? Chord-sampled bbox proxy, not true line/rect
 *      intersection — enough to baseline order of magnitude, not
 *      precise enough to gate on.
 *
 * A/B/C-mismatch/ink-no-cards are true defects and gate the exit code
 * (this doubles as a regression guard against ever reintroducing a cull
 * bug). Void%/width/edge-through-card are measurements, not gated.
 *
 * Usage:
 *   cd apps/web
 *   npm run audit-cull
 *
 *   PAYLOAD_PATH=/tmp/other.json npm run audit-cull   # override fixture
 *   FOCAL_NAME="..." npm run audit-cull               # different focal
 *   FOCAL_ID=<uuid> npm run audit-cull
 *   SCALES=0.2,0.55,1.0 npm run audit-cull            # fewer zoom levels
 *
 * The script expects a TreePayload-shaped JSON at:
 *   apps/web/lib/tree/pedigree-v3/__tests__/fixtures/julian-payload.json
 * Capture from `/api/trees/<treeId>/payload?since=` while logged in,
 * dump the `.payload` field to that file (gitignored — real family
 * data never enters the repo).
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { buildIndexes } from "../../indexes";
import type { TreePayload } from "../../types";
import { computePedigreeLayoutV3, type PedigreeV3Layout } from "../index";
import { SLOT } from "../types";
import { buildGridIndex, queryGrid } from "../spatial-index";
import { buildEdgePaths } from "../edge-paths";
import { cullRect } from "../../viewport-cull";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAYLOAD_PATH =
  process.env.PAYLOAD_PATH ??
  join(HERE, "..", "__tests__", "fixtures", "julian-payload.json");
const FOCAL_NAME = process.env.FOCAL_NAME ?? "Julian de Groot";
const FOCAL_ID = process.env.FOCAL_ID ?? null;
const SCALES = (process.env.SCALES ?? "0.2,0.24,0.3,0.45,0.55,0.7,0.9,1.0")
  .split(",")
  .map(Number);
const VP_W = Number(process.env.VP_W ?? "1600");
const VP_H = Number(process.env.VP_H ?? "900");
// Cross-scale repro comparison: "zoomed in" vs "zoomed out" (Julian's
// report — empty+lined up close, populated-looking two notches out).
const REPRO_IN = Number(process.env.REPRO_IN ?? "0.55");
const REPRO_OUT = Number(process.env.REPRO_OUT ?? "0.24");

function loadPayload(): TreePayload {
  let raw: string;
  try {
    raw = readFileSync(PAYLOAD_PATH, "utf-8");
  } catch (err) {
    throw new Error(
      `Could not read payload at ${PAYLOAD_PATH}.\n` +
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

function main(): void {
  console.log(`Loading payload: ${PAYLOAD_PATH}`);
  const payload = loadPayload();
  console.log(
    `  ${payload.persons.length} persons, ${payload.relations.length} relations`
  );
  const indexes = buildIndexes(payload);
  const focalId = findFocal(payload);
  const focalPerson = payload.persons.find((p) => p.id === focalId);
  console.log(`  focal: ${focalId} — ${focalPerson?.name ?? "?"}`);

  let defects = 0;

  const t0 = performance.now();
  const layout: PedigreeV3Layout = computePedigreeLayoutV3(indexes, {
    focusedId: focalId,
    mode: "everyone",
  });
  const layoutMs = performance.now() - t0;
  console.log(
    `\nlayout: nodes=${layout.nodes.size} edges=${layout.edges.length} ` +
      `bbox=${JSON.stringify(layout.bbox)} (${layoutMs.toFixed(0)}ms)`
  );
  let edgePts = 0;
  for (const e of layout.edges) edgePts += e.points.length;
  console.log(`edge points total=${edgePts}`);

  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  const grid = buildGridIndex(
    layout.nodes,
    SLOT.CARD_W,
    SLOT.CARD_H,
    slotPad,
    layout.bbox.w,
    layout.bbox.h
  );
  console.log(
    `grid: ${grid.cols}x${grid.rows} cellSize=${grid.cellSize} cells=${grid.cols * grid.rows}`
  );

  // ── Audit A: every node round-trips through the grid via its own rect.
  let missing = 0;
  const missSamples: string[] = [];
  for (const [id, n] of layout.nodes) {
    const left = n.x + slotPad;
    let found = false;
    for (const got of queryGrid(grid, left, n.y, left + SLOT.CARD_W, n.y + SLOT.CARD_H)) {
      if (got === id) {
        found = true;
        break;
      }
    }
    if (!found) {
      missing++;
      if (missSamples.length < 8) missSamples.push(`${id}@(${n.x | 0},${n.y | 0})`);
    }
  }
  console.log(`\naudit A (grid round-trip): missing=${missing}`, missSamples);
  if (missing > 0) defects++;

  // ── Audit B: every node inside the normalized bbox.
  let oob = 0;
  const oobSamples: string[] = [];
  for (const [id, n] of layout.nodes) {
    if (n.x < 0 || n.x > layout.bbox.w || n.y < 0 || n.y > layout.bbox.h) {
      oob++;
      if (oobSamples.length < 5) oobSamples.push(`${id}@(${n.x | 0},${n.y | 0})`);
    }
  }
  console.log(`audit B (in-bbox): out-of-bbox=${oob}`, oobSamples);
  if (oob > 0) defects++;

  // ── Audit C: viewport sweep — grid-vs-scan agreement, void%, cross-scale repro.
  const edgePaths = buildEdgePaths(layout.edges);
  const segGroups: Array<Array<{ bbox: { minX: number; minY: number; maxX: number; maxY: number } }>> = [
    edgePaths.familyPaths as never,
    edgePaths.longBusCurveSegs as never,
    edgePaths.partnerThinSegs as never,
    edgePaths.crossGenSegs as never,
    edgePaths.endedPartnerSegs as never,
  ];

  const truthByScale = new Map<number, Map<string, number>>();
  const inkByScale = new Map<number, Map<string, number>>();
  let cullBugCells = 0;
  const cullBugSamples: string[] = [];
  console.log(`\naudit C (viewport sweep, scales=${SCALES.join(",")}):`);
  for (const s of SCALES) {
    const stepX = Math.max(1, Math.floor(layout.bbox.w / 80));
    const stepY = Math.max(1, Math.floor(layout.bbox.h / 48));
    let cells = 0;
    let mismatch = 0;
    let inkNoCards = 0;
    let empty = 0;
    let emptyInk = 0;
    const tMap = new Map<string, number>();
    const iMap = new Map<string, number>();
    truthByScale.set(s, tMap);
    inkByScale.set(s, iMap);
    for (let cy = 0; cy <= layout.bbox.h; cy += stepY) {
      for (let cx = 0; cx <= layout.bbox.w; cx += stepX) {
        // Same rect the live viewer culls against (see viewport-cull.ts):
        // tx/ty are back-solved so canvas point (cx, cy) sits at viewport
        // centre, mirroring writeTransform's translate3d(tx, ty, 0)
        // scale(s). Velocity omitted — this sweep probes the settled
        // rect at every grid point, algebraically identical to the old
        // inline margin math at v=0.
        const { minX, maxX, minY, maxY } = cullRect(
          VP_W,
          VP_H,
          s,
          VP_W / 2 - cx * s,
          VP_H / 2 - cy * s
        );
        cells++;

        const seen = new Set<string>();
        let candidates = 0;
        for (const id of queryGrid(grid, minX, minY, maxX, maxY)) {
          if (seen.has(id)) continue;
          seen.add(id);
          const n = layout.nodes.get(id);
          if (!n) continue;
          const l = n.x + slotPad;
          if (l + SLOT.CARD_W < minX || l > maxX || n.y + SLOT.CARD_H < minY || n.y > maxY)
            continue;
          candidates++;
        }
        let truth = 0;
        for (const [, n] of layout.nodes) {
          const l = n.x + slotPad;
          if (l + SLOT.CARD_W < minX || l > maxX || n.y + SLOT.CARD_H < minY || n.y > maxY)
            continue;
          truth++;
        }
        if (truth !== candidates) mismatch++;

        let ink = 0;
        for (const g of segGroups) {
          for (const seg of g) {
            const b = seg.bbox;
            if (b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) ink++;
          }
        }
        const key = `${cx}:${cy}`;
        tMap.set(key, truth);
        iMap.set(key, ink);
        if (truth === 0) {
          empty++;
          if (ink > 0) emptyInk++;
        }
        if (ink > 0 && candidates === 0 && truth > 0) {
          inkNoCards++;
          if (cullBugSamples.length < 6)
            cullBugSamples.push(`s=${s} (${cx},${cy}) ink=${ink} truth=${truth}`);
        }
      }
    }
    cullBugCells += inkNoCards;
    console.log(
      `  s=${s}: cells=${cells} MISMATCH=${mismatch} ink-no-cards(truth>0)=${inkNoCards} ` +
        `EMPTY=${empty} (${((empty / cells) * 100).toFixed(0)}%) empty-with-ink=${emptyInk} (${((emptyInk / cells) * 100).toFixed(0)}%)`
    );
    if (mismatch > 0) defects++;
  }
  console.log(`audit C: cull-bug cells (ink, 0 candidates, truth>0) total=${cullBugCells}`);
  if (cullBugSamples.length) console.log("  samples:", cullBugSamples);
  if (cullBugCells > 0) defects++;

  const tIn = truthByScale.get(REPRO_IN);
  const iIn = inkByScale.get(REPRO_IN);
  const tOut = truthByScale.get(REPRO_OUT);
  if (tIn && iIn && tOut) {
    let repro = 0;
    let total = 0;
    for (const [key, tr] of tIn) {
      total++;
      if (tr === 0 && (iIn.get(key) ?? 0) > 0 && (tOut.get(key) ?? 0) > 30) repro++;
    }
    console.log(
      `cross-scale repro (empty+lined @${REPRO_IN}, >30 cards @${REPRO_OUT}): ` +
        `${repro}/${total} (${((repro / total) * 100).toFixed(1)}%)`
    );
  }

  // ── Audit D: width attribution — main cone alone vs. full packed layout.
  console.log(`\naudit D (width attribution):`);
  for (const packing of ["off", "on"] as const) {
    const l = computePedigreeLayoutV3(indexes, {
      focusedId: focalId,
      mode: "everyone",
      packing,
    });
    const rowSpans = new Map<number, { min: number; max: number }>();
    for (const [, n] of l.nodes) {
      const r = rowSpans.get(n.y) ?? { min: Infinity, max: -Infinity };
      r.min = Math.min(r.min, n.x);
      r.max = Math.max(r.max, n.x);
      rowSpans.set(n.y, r);
    }
    let widest = 0;
    for (const r of rowSpans.values()) widest = Math.max(widest, r.max - r.min);
    console.log(
      `  packing=${packing}: nodes=${l.nodes.size} bbox=${l.bbox.w}x${l.bbox.h} ` +
        `aspect=${(l.bbox.w / Math.max(1, l.bbox.h)).toFixed(1)} rows=${rowSpans.size} widestRowSpan=${widest}`
    );
  }

  // ── Audit E: edge-through-card — polyline-sampled bbox proxy on
  // long-distance connectors, excluding each edge's own endpoint
  // regions (first/last 15% of its length) where touching a card is
  // correct, not a defect. Selected by geometric length, not `kind` —
  // which edge kind ends up spanning long distances is data/focal
  // dependent (e.g. "long-bus-curve"/"cross-gen" are the obvious
  // candidates, but a plain "bus" or "trunk" can span just as far once
  // leftover-component packing spreads a family's shelf wide), so a
  // kind allowlist silently under-reports on some trees.
  const edgeLength = (points: number[]): number => {
    let len = 0;
    for (let i = 0; i + 3 < points.length; i += 2) {
      len += Math.hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1]);
    }
    return len;
  };
  const samplePolyline = (
    points: number[],
    count: number
  ): Array<{ x: number; y: number; t: number }> => {
    const total = edgeLength(points);
    const out: Array<{ x: number; y: number; t: number }> = [];
    if (total === 0) return out;
    for (let i = 0; i <= count; i++) {
      const target = (total * i) / count;
      let walked = 0;
      for (let s = 0; s + 3 < points.length; s += 2) {
        const x1 = points[s];
        const y1 = points[s + 1];
        const x2 = points[s + 2];
        const y2 = points[s + 3];
        const segLen = Math.hypot(x2 - x1, y2 - y1);
        const isLastSeg = s + 4 >= points.length;
        if (walked + segLen >= target || isLastSeg) {
          const segT = segLen === 0 ? 0 : Math.min(1, Math.max(0, (target - walked) / segLen));
          out.push({ x: x1 + (x2 - x1) * segT, y: y1 + (y2 - y1) * segT, t: i / count });
          break;
        }
        walked += segLen;
      }
    }
    return out;
  };

  const LONG_EDGE_MIN = Number(process.env.LONG_EDGE_MIN ?? String(Math.max(VP_W, VP_H) * 2));
  const throughCardEdges = layout.edges.filter((e) => edgeLength(e.points) >= LONG_EDGE_MIN);
  const SAMPLES_PER_EDGE = 20;
  const ENDPOINT_EXCLUSION = 0.15;
  let throughCardHits = 0;
  let edgesWithHit = 0;
  for (const e of throughCardEdges) {
    let hitThisEdge = false;
    for (const { x: px, y: py, t } of samplePolyline(e.points, SAMPLES_PER_EDGE)) {
      if (t < ENDPOINT_EXCLUSION || t > 1 - ENDPOINT_EXCLUSION) continue;
      for (const id of queryGrid(grid, px, py, px, py)) {
        const n = layout.nodes.get(id);
        if (!n) continue;
        const l = n.x + slotPad;
        if (px >= l && px <= l + SLOT.CARD_W && py >= n.y && py <= n.y + SLOT.CARD_H) {
          throughCardHits++;
          hitThisEdge = true;
        }
      }
    }
    if (hitThisEdge) edgesWithHit++;
  }
  const kindCounts = new Map<string, number>();
  for (const e of throughCardEdges) kindCounts.set(e.kind, (kindCounts.get(e.kind) ?? 0) + 1);
  console.log(
    `\naudit E (edge-through-card, bbox-proxy baseline, length≥${LONG_EDGE_MIN}px): ` +
      `${throughCardEdges.length} long-distance edges ${JSON.stringify(Object.fromEntries(kindCounts))}, ` +
      `${edgesWithHit} cross a card away from their own endpoints (${throughCardHits} sample hits). ` +
      `Measurement only — not gated, not fixed here.`
  );

  console.log("");
  if (defects === 0) {
    console.log("PASS — audits A/B/C zero-defect (no cull bug).");
  } else {
    console.log(`FAIL — ${defects} audit(s) found real defects. See above.`);
    process.exitCode = 1;
  }
}

main();
