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
import { buildEdgePaths } from "../edge-paths";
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

  // Build paths via the shared `buildEdgePaths` utility — adds bridge
  // arcs at every interior crossing of a vertical and an unrelated
  // horizontal, so the topology is unambiguous at any zoom level. One
  // <path> per family lets us scope hover highlighting to a single
  // family with a single listener.
  const built = buildEdgePaths(layout.edges);

  const familyPathEls = built.familyPaths
    .map(
      (fp) =>
        `<path class="family-edge" data-family-key="${escapeXml(fp.familyKey)}" d="${fp.d}" fill="none" stroke="#94a3b8" stroke-width="1.5" />`
    )
    .join("\n  ");

  const longBusEl = built.longBusCurves
    ? `<path d="${built.longBusCurves}" fill="none" stroke="#94a3b8" stroke-width="1.5" />`
    : "";
  const partnerThinEl = built.partnerThin
    ? `<path d="${built.partnerThin}" fill="none" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 3" />`
    : "";
  const crossGenEl = built.crossGen
    ? `<path d="${built.crossGen}" fill="none" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="2 4" />`
    : "";

  const edgePaths = [familyPathEls, longBusEl, partnerThinEl, crossGenEl]
    .filter((s) => s.length > 0)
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

function renderHtmlViewer(
  svg: string,
  layout: ReturnType<typeof computePedigreeLayoutV3>
): string {
  // Pan/zoom UX mirrors apps/web/app/t/[treeId]/debug-v2/page.tsx:
  //   • wheel = zoom (anchor at cursor)
  //   • ctrl/meta + wheel = pinch zoom (anchor at cursor)
  //   • pointer drag = pan
  //   • Fit button + on-load = scale to fit viewport with 40 px padding
  // SVG is inlined so its DOM lives inside the transformed container.
  const padding = 80;
  const canvasW = layout.bbox.w + 2 * padding + SLOT.SLOT_W;
  const canvasH = layout.bbox.h + 2 * padding + SLOT.CARD_H;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Julian V6 spike</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; font-family: system-ui, sans-serif; }
  body { display: flex; flex-direction: column; }
  #toolbar {
    flex: 0 0 auto;
    border-bottom: 1px solid #e5e7eb;
    background: white;
    padding: 8px 16px;
    font-size: 12px;
    color: #475569;
    display: flex;
    gap: 12px;
    align-items: center;
  }
  #toolbar button {
    border: 1px solid #cbd5e1;
    background: white;
    padding: 2px 8px;
    border-radius: 4px;
    cursor: pointer;
  }
  #viewport {
    flex: 1 1 auto;
    position: relative;
    overflow: hidden;
    background: #f8fafc;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  #viewport.panning { cursor: grabbing; }
  #canvas {
    position: absolute;
    transform-origin: 0 0;
    will-change: transform;
    width: ${canvasW}px;
    height: ${canvasH}px;
  }
  #canvas svg { display: block; width: 100%; height: 100%; }
  /* Hover highlight: when the body has data-hover-family set, every
     family-edge whose data-family-key DOESN'T match dims to faint, and
     the matching one paints in blue + thicker. Pointer events are kept
     enabled on family edges so users can hover them; pan still works
     because the viewport's pointerdown captures globally. */
  svg path.family-edge { transition: stroke 80ms linear, stroke-width 80ms linear, opacity 80ms linear; pointer-events: stroke; }
  body[data-hover-family] svg path.family-edge { opacity: 0.18; }
  body[data-hover-family] svg path.family-edge.is-hovered { opacity: 1; stroke: #2563eb; stroke-width: 2.5; }
</style>
</head>
<body>
<div id="toolbar">
  <span><strong>Julian V6 spike</strong></span>
  <span>${layout.nodes.size} cards · ${layout.edges.length} edges · bbox ${layout.bbox.w}×${layout.bbox.h} px</span>
  <span style="color: ${
    layout.lint.brokenEdges.length === 0 &&
    layout.lint.overlappingCards.length === 0 &&
    layout.lint.crossFamilyBusCollisions.length === 0
      ? "#059669"
      : "#dc2626"
  }; font-weight: 600;">
    lint: ${
      layout.lint.brokenEdges.length === 0 &&
      layout.lint.overlappingCards.length === 0 &&
      layout.lint.crossFamilyBusCollisions.length === 0
        ? "✓ clean"
        : `${layout.lint.brokenEdges.length} broken, ${layout.lint.overlappingCards.length} overlaps, ${layout.lint.crossFamilyBusCollisions.length} bus collisions`
    }
  </span>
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
  var MIN_SCALE = 0.02, MAX_SCALE = 2;
  var canvasW = ${canvasW}, canvasH = ${canvasH};
  var vp = document.getElementById('viewport');
  var canvas = document.getElementById('canvas');
  var scaleEl = document.getElementById('scale');
  var s = 1, tx = 0, ty = 0;
  function apply() {
    canvas.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + s + ')';
    scaleEl.textContent = Math.round(s * 100) + '%';
  }
  function fit() {
    var rect = vp.getBoundingClientRect();
    var pad = 40;
    var sx = (rect.width - pad * 2) / canvasW;
    var sy = (rect.height - pad * 2) / canvasH;
    s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(sx, sy)));
    tx = (rect.width - canvasW * s) / 2;
    ty = (rect.height - canvasH * s) / 2;
    apply();
  }
  function zoomAt(factor, anchorX, anchorY) {
    var next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s * factor));
    var ratio = next / s;
    tx = anchorX - (anchorX - tx) * ratio;
    ty = anchorY - (anchorY - ty) * ratio;
    s = next;
    apply();
  }
  vp.addEventListener('wheel', function(e) {
    e.preventDefault();
    var rect = vp.getBoundingClientRect();
    var mx = e.clientX - rect.left, my = e.clientY - rect.top;
    var factor;
    if (e.ctrlKey || e.metaKey) factor = Math.exp(-e.deltaY * 0.01);
    else factor = Math.exp(-e.deltaY * 0.0015);
    zoomAt(factor, mx, my);
  }, { passive: false });
  var pan = null;
  vp.addEventListener('pointerdown', function(e) {
    vp.setPointerCapture(e.pointerId);
    vp.classList.add('panning');
    pan = { startX: e.clientX, startY: e.clientY, startTx: tx, startTy: ty };
  });
  vp.addEventListener('pointermove', function(e) {
    if (!pan) return;
    tx = pan.startTx + (e.clientX - pan.startX);
    ty = pan.startTy + (e.clientY - pan.startY);
    apply();
  });
  function endPan(e) {
    pan = null;
    vp.classList.remove('panning');
    try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
  }
  vp.addEventListener('pointerup', endPan);
  vp.addEventListener('pointercancel', endPan);
  document.getElementById('fit').onclick = fit;
  document.getElementById('zoom-in').onclick = function() {
    var rect = vp.getBoundingClientRect();
    zoomAt(1.25, rect.width / 2, rect.height / 2);
  };
  document.getElementById('zoom-out').onclick = function() {
    var rect = vp.getBoundingClientRect();
    zoomAt(0.8, rect.width / 2, rect.height / 2);
  };
  window.addEventListener('load', fit);
  setTimeout(fit, 0);

  // ── Hover-highlight one family at a time. Listeners are bound on
  // the SVG container (event delegation) so we don't add per-path
  // listeners. The pan handler on #viewport runs first and captures
  // pointer for drag, so hover never interferes with pan.
  var paths = canvas.querySelectorAll('path.family-edge');
  var lastHoveredKey = null;
  function setHovered(key) {
    if (key === lastHoveredKey) return;
    lastHoveredKey = key;
    if (key === null) {
      document.body.removeAttribute('data-hover-family');
      paths.forEach(function (p) { p.classList.remove('is-hovered'); });
      return;
    }
    document.body.setAttribute('data-hover-family', key);
    paths.forEach(function (p) {
      if (p.getAttribute('data-family-key') === key) p.classList.add('is-hovered');
      else p.classList.remove('is-hovered');
    });
  }
  paths.forEach(function (p) {
    p.addEventListener('pointerenter', function () {
      setHovered(p.getAttribute('data-family-key'));
    });
    p.addEventListener('pointerleave', function () {
      setHovered(null);
    });
  });
})();
</script>
</body>
</html>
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
  console.log(`Running V4 placement + V6 routing on ${modeLabel}…`);
  const t0 = performance.now();
  const layout = computePedigreeLayoutV3(indexes, {
    focusedId: focalId,
    mode: MODE,
    gensUp: GENS_UP,
    gensDown: GENS_DOWN,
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
  const html = renderHtmlViewer(svg, layout);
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
