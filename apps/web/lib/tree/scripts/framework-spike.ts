#!/usr/bin/env tsx
/**
 * Framework spike — Path A from /Users/juliandegroot/.claude/plans/okay-so-i-went-woolly-pascal.md.
 *
 * Loads Julian's tree payload, runs the production framework's `computeLayout`
 * (relatives-tree's `calcTree` plus our wrapper) with a configurable cap, and
 * renders the result as a static SVG + HTML viewer for visual review.
 *
 * The point: prove (or disprove) that calcTree handles Julian's full set
 * without the cap-ladder's failsafe stepping down. If it works, we delete
 * V6 and ship the framework uncapped. If it throws, we fall back to Path B.
 *
 * Usage:
 *   cd apps/web
 *   npm run framework-spike                           # default: cap=1500 (current production)
 *   CAP=99999999 npm run framework-spike              # uncapped — the real Path A test
 *   GENS_UP=99 GENS_DOWN=99 npm run framework-spike   # full ancestry/descendency
 *   FOCAL_NAME="..." npm run framework-spike          # different focal
 *   OUT=/tmp/whatever.svg npm run framework-spike     # different output path
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { buildIndexes } from "../indexes";
import type { TreePayload } from "../types";
import { computeLayout, CARD_DIMENSIONS, LAYOUT_UNITS } from "../layout";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAYLOAD_PATH = join(
  HERE,
  "..",
  "pedigree-v3",
  "__tests__",
  "fixtures",
  "julian-payload.json"
);
const OUT_PATH = process.env.OUT ?? "/tmp/julian-framework.svg";
const HTML_OUT_PATH = OUT_PATH.replace(/\.svg$/, ".html");
const FOCAL_NAME = process.env.FOCAL_NAME ?? "Julian de Groot";
const FOCAL_ID = process.env.FOCAL_ID ?? null;
const CAP = Number(process.env.CAP ?? "1500");
const GENS_UP = Number(process.env.GENS_UP ?? "99");
const GENS_DOWN = Number(process.env.GENS_DOWN ?? "99");

const { CARD_W, CARD_H } = CARD_DIMENSIONS;
const { HALF_W, HALF_H } = LAYOUT_UNITS;

function loadPayload(): TreePayload {
  const raw = readFileSync(PAYLOAD_PATH, "utf-8");
  return JSON.parse(raw) as TreePayload;
}

function findFocal(payload: TreePayload): string {
  if (FOCAL_ID) {
    const exists = payload.persons.some((p) => p.id === FOCAL_ID);
    if (!exists) throw new Error(`FOCAL_ID=${FOCAL_ID} not in payload`);
    return FOCAL_ID;
  }
  const needle = FOCAL_NAME.toLowerCase();
  const matches = payload.persons.filter((p) =>
    (p.nameLower ?? p.name.toLowerCase()).includes(needle)
  );
  if (matches.length === 0) {
    throw new Error(`No person matches FOCAL_NAME="${FOCAL_NAME}"`);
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

interface FrameworkLayout {
  nodes: Array<{ id: string; x: number; y: number }>;
  connectors: ReadonlyArray<readonly number[]>;
  canvasWidth: number;
  canvasHeight: number;
}

function renderSvg(
  layout: FrameworkLayout,
  personById: Map<string, { name: string }>
): string {
  const padding = 80;
  const width = layout.canvasWidth + 2 * padding + CARD_W;
  const height = layout.canvasHeight + 2 * padding + CARD_H;
  const minX = -padding;
  const minY = -padding;

  // Connectors are 4-tuple [x1, y1, x2, y2] in half-slot units. Multiply
  // by HALF_W / HALF_H to get pixels, same as FamilyTreeViewer does at
  // render time.
  const lines = layout.connectors
    .map(([x1, y1, x2, y2]) =>
      `M${x1 * HALF_W} ${y1 * HALF_H} L${x2 * HALF_W} ${y2 * HALF_H}`
    )
    .join(" ");

  const cards = layout.nodes
    .map((n) => {
      const name = personById.get(n.id)?.name ?? "(unnamed)";
      return (
        `<g transform="translate(${n.x} ${n.y})">` +
        `<rect width="${CARD_W}" height="${CARD_H}" rx="6" ` +
        `fill="white" stroke="#475569" stroke-width="1" />` +
        `<text x="${CARD_W / 2}" y="${CARD_H / 2 + 4}" ` +
        `font-family="system-ui, sans-serif" font-size="11" ` +
        `text-anchor="middle" fill="#0f172a">${escapeXml(name)}</text>` +
        `</g>`
      );
    })
    .join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     viewBox="${minX} ${minY} ${width} ${height}"
     width="${width}" height="${height}"
     shape-rendering="crispEdges">
  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#f8fafc" />
  ${lines ? `<path d="${lines}" stroke="#cbd5e1" stroke-width="1.5" fill="none" stroke-linecap="round" />` : ""}
  ${cards}
</svg>
`;
}

function renderHtmlViewer(
  svg: string,
  layout: FrameworkLayout,
  meta: { cap: number; persons: number; layoutMs: number; usedCap: boolean }
): string {
  const padding = 80;
  const canvasW = layout.canvasWidth + 2 * padding + CARD_W;
  const canvasH = layout.canvasHeight + 2 * padding + CARD_H;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Julian framework spike (cap=${meta.cap})</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; font-family: system-ui, sans-serif; }
  body { display: flex; flex-direction: column; }
  #toolbar { flex: 0 0 auto; border-bottom: 1px solid #e5e7eb; background: white; padding: 8px 16px; font-size: 12px; color: #475569; display: flex; gap: 12px; align-items: center; }
  #toolbar button { border: 1px solid #cbd5e1; background: white; padding: 2px 8px; border-radius: 4px; cursor: pointer; }
  #viewport { flex: 1 1 auto; position: relative; overflow: hidden; background: #f8fafc; cursor: grab; touch-action: none; user-select: none; }
  #viewport.panning { cursor: grabbing; }
  #canvas { position: absolute; transform-origin: 0 0; will-change: transform; width: ${canvasW}px; height: ${canvasH}px; }
  #canvas svg { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="toolbar">
  <span><strong>Julian framework spike</strong></span>
  <span>${layout.nodes.length} cards · ${layout.connectors.length} connectors · canvas ${Math.round(layout.canvasWidth)}×${Math.round(layout.canvasHeight)} px</span>
  <span>cap=${meta.cap} (${meta.usedCap ? "saturated" : "headroom"})</span>
  <span>layout ${meta.layoutMs.toFixed(1)} ms</span>
  <button id="fit">Fit</button>
  <button id="zoom-in">+</button>
  <button id="zoom-out">−</button>
  <span id="scale">100%</span>
  <span style="color: #94a3b8;">drag = pan · wheel/pinch = zoom</span>
</div>
<div id="viewport">
  <div id="canvas">${svg}</div>
</div>
<script>
(function() {
  var MIN_SCALE = 0.005, MAX_SCALE = 4;
  var canvasW = ${canvasW}, canvasH = ${canvasH};
  var vp = document.getElementById('viewport');
  var canvas = document.getElementById('canvas');
  var scaleEl = document.getElementById('scale');
  var s = 1, tx = 0, ty = 0;
  function apply() { canvas.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + s + ')'; scaleEl.textContent = Math.round(s * 100) + '%'; }
  function fit() { var rect = vp.getBoundingClientRect(); var pad = 40; var sx = (rect.width - pad*2) / canvasW; var sy = (rect.height - pad*2) / canvasH; s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(sx, sy))); tx = (rect.width - canvasW*s)/2; ty = (rect.height - canvasH*s)/2; apply(); }
  function zoomAt(factor, ax, ay) { var next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s*factor)); var ratio = next/s; tx = ax - (ax - tx)*ratio; ty = ay - (ay - ty)*ratio; s = next; apply(); }
  vp.addEventListener('wheel', function(e) { e.preventDefault(); var rect = vp.getBoundingClientRect(); var mx = e.clientX-rect.left, my = e.clientY-rect.top; var f = (e.ctrlKey||e.metaKey) ? Math.exp(-e.deltaY*0.01) : Math.exp(-e.deltaY*0.0015); zoomAt(f, mx, my); }, { passive: false });
  var pan = null;
  vp.addEventListener('pointerdown', function(e) { vp.setPointerCapture(e.pointerId); vp.classList.add('panning'); pan = { sx: e.clientX, sy: e.clientY, tx: tx, ty: ty }; });
  vp.addEventListener('pointermove', function(e) { if (!pan) return; tx = pan.tx + (e.clientX - pan.sx); ty = pan.ty + (e.clientY - pan.sy); apply(); });
  function endPan(e) { pan = null; vp.classList.remove('panning'); try { vp.releasePointerCapture(e.pointerId); } catch (_) {} }
  vp.addEventListener('pointerup', endPan); vp.addEventListener('pointercancel', endPan);
  document.getElementById('fit').onclick = fit;
  document.getElementById('zoom-in').onclick = function() { var r = vp.getBoundingClientRect(); zoomAt(1.25, r.width/2, r.height/2); };
  document.getElementById('zoom-out').onclick = function() { var r = vp.getBoundingClientRect(); zoomAt(0.8, r.width/2, r.height/2); };
  window.addEventListener('load', fit);
  setTimeout(fit, 0);
})();
</script>
</body>
</html>
`;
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

  console.log(
    `Running framework computeLayout (cap=${CAP}, gensUp=${GENS_UP}, gensDown=${GENS_DOWN})…`
  );
  const t0 = performance.now();
  let layout: ReturnType<typeof computeLayout>;
  try {
    layout = computeLayout(indexes, focalId, GENS_UP, GENS_DOWN);
  } catch (err) {
    console.error("");
    console.error("computeLayout THREW. This is the calcTree-throws case Path A is testing for.");
    console.error("  ", (err as Error).message);
    console.error("  ", (err as Error).stack?.split("\n").slice(0, 5).join("\n  "));
    process.exitCode = 2;
    return;
  }
  const layoutMs = performance.now() - t0;

  if (!layout || layout.nodes.length === 0) {
    console.log(
      `  EMPTY layout returned (calcTree throw caught by wrapper, or no allowed set). cap=${CAP} too low or topology broke calcTree.`
    );
    process.exitCode = 1;
    return;
  }

  const usedCap = layout.nodes.length >= CAP - 5; // close to the cap = saturated
  console.log(
    `  ${layout.nodes.length} cards, ${layout.connectors.length} connectors, ${layoutMs.toFixed(1)} ms${usedCap ? " (saturated cap)" : ""}`
  );
  console.log(`  canvas: ${Math.round(layout.canvasWidth)}×${Math.round(layout.canvasHeight)} px`);

  const personById = new Map(
    payload.persons.map((p) => [p.id, { name: p.name }])
  );

  console.log(`Rendering SVG…`);
  const fwLayout: FrameworkLayout = {
    nodes: layout.nodes,
    connectors: layout.connectors as unknown as ReadonlyArray<readonly number[]>,
    canvasWidth: layout.canvasWidth,
    canvasHeight: layout.canvasHeight,
  };
  const svg = renderSvg(fwLayout, personById);
  writeFileSync(OUT_PATH, svg, "utf-8");
  console.log(`  wrote ${OUT_PATH} (${svg.length} bytes)`);

  console.log(`Rendering HTML viewer (pan/zoom)…`);
  const html = renderHtmlViewer(svg, fwLayout, {
    cap: CAP,
    persons: payload.persons.length,
    layoutMs,
    usedCap,
  });
  writeFileSync(HTML_OUT_PATH, html, "utf-8");
  console.log(`  wrote ${HTML_OUT_PATH} (${html.length} bytes)`);

  console.log("");
  if (usedCap) {
    console.log(
      `RESULT: cap saturated. Re-run with CAP=${CAP * 4} to test if calcTree handles a larger window.`
    );
  } else {
    console.log(`RESULT: cap had headroom (${layout.nodes.length}/${CAP}). calcTree handled the full BFS window.`);
  }
}

main();
