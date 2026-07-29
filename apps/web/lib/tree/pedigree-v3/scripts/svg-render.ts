// Shared SVG/HTML renderers for the pedigree-v3 spike scripts.
// Extracted verbatim from render-spike.ts (Milestone 0) so both
// render-spike.ts (real payload) and render-fixtures.ts (synthetic
// fixtures) emit identical markup; only the viewer title is a
// parameter. Not imported by any production code.

import { buildEdgePaths } from "../edge-paths";
import { SLOT } from "../types";
import type { PedigreeV3Layout } from "../index";

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderSvg(
  layout: PedigreeV3Layout,
  personById: ReadonlyMap<string, { name: string }>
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

export function renderHtmlViewer(
  svg: string,
  layout: PedigreeV3Layout,
  title: string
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
<title>${escapeXml(title)}</title>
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
  <span><strong>${escapeXml(title)}</strong></span>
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
