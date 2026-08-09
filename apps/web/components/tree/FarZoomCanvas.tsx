"use client";

import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { SLOT } from "@/lib/tree/pedigree-v3/types";

// Far-zoom renderer for the V6 tree.
//
// Below ~15% zoom the DOM card layer stops being a sensible way to draw
// a family tree: a 210×70 card paints at under 32 px wide, so every card
// is a colored speck — but each one still costs a div, a style object, a
// React element and a reconciliation pass, and at "iedereen" scale there
// are 13,000 of them. That is the zoom-out meltdown: the browser is
// asked to lay out and composite thousands of elements per cull tick
// while the user is still moving the wheel.
//
// A speck does not need the DOM. This component draws the *entire* tree
// — every person, every connector — into one viewport-sized <canvas>.
// Cost is one clearRect plus a handful of batched path fills, and it is
// flat in the number of people rather than in the number of DOM nodes,
// so 13k renders in about the same time as 1k.
//
// It deliberately owns no React state and re-renders never during a
// gesture: the parent calls `draw()` imperatively from its per-frame
// transform path (the same place it writes the CSS transform), and
// `draw()` reads the live pan/zoom refs through the `readView` prop.
// React is out of the frame loop entirely.

export interface FarZoomDots {
  // Card top-left positions in canvas coordinates, packed as
  // [x0, y0, x1, y1, …]. Float32 is plenty: layout coordinates are
  // integers under ~10^6 and we draw at ≤5% zoom.
  xy: Float32Array;
  // Draw class per person: 0=M, 1=V, 2=X, +3 when the person is hidden.
  cls: Uint8Array;
  count: number;
}

export interface FarZoomEdges {
  // All polyline points, concatenated: [x0, y0, x1, y1, …].
  xy: Float32Array;
  // Start index into `xy` for polyline i, with a trailing sentinel, so
  // polyline i spans [starts[i], starts[i + 1]).
  starts: Uint32Array;
  count: number;
}

export interface FarZoomCanvasHandle {
  draw: () => void;
}

interface FarZoomCanvasProps {
  // When false the canvas is hidden and `draw()` is a no-op, so the
  // parent can keep calling it unconditionally from its frame loop.
  active: boolean;
  dots: FarZoomDots | null;
  edges: FarZoomEdges | null;
  // Card top-left of the focused person, for the locator ring.
  focus: { x: number; y: number } | null;
  // Live viewport transform. Must be a stable callback that reads refs;
  // it is invoked once per frame.
  readView: () => { s: number; tx: number; ty: number };
}

// Dot fills. NOT the card's own background: a PersonCard is a pale body
// with a 3 px saturated stripe, and at 3% zoom a pale fill on the
// near-white canvas is invisible — the whole tree would read as an empty
// page. These are the card accent hues lightened toward the body colour:
// same three families of colour as the cards, but with enough contrast
// against #fafafa to survive at 6×2 device pixels.
export const DOT_FILL = ["#6b87a8", "#b07186", "#a29b94"] as const;
// Hidden people (owner/admin "show hidden" mode) keep their hue and lose
// weight, matching the 0.45 opacity the DOM cards use.
const HIDDEN_ALPHA = 0.45;

// Connector wash. One stroke call for every polyline in the tree; alpha
// fades with distance so the lines read as structure at 15% and as a
// faint grain at full-tree fit instead of a gray fog over the dots.
const EDGE_COLOR = "#94a3b8";

// Above this many polyline points we skip connectors entirely. ~13k
// people route to roughly 100k points, comfortably inside it; the cap
// exists so a pathological tree degrades to "dots only" rather than to
// a stuttering frame loop.
export const FAR_EDGE_POINT_BUDGET = 600_000;

// The connector wash used to be re-stroked into the live canvas on
// every single frame — ~100k polyline points through a dpr-scaled
// Retina backing store, which is a 5–30ms Skia stroke and occasionally
// blows the 16ms frame budget during a drag. Edges only need to look
// crisp; they don't need to be *live* the way the dots and focus ring
// do (those must track the finger exactly). So connectors are stroked
// into an offscreen snapshot at cull cadence (`EDGE_SNAPSHOT_MS`,
// matching FamilyTreeViewerV6's GESTURE_CULL_MS) and every frame just
// blits that snapshot with one `drawImage`, scaled/translated to the
// live transform. The snapshot canvas is oversized by
// `EDGE_SNAPSHOT_MARGIN` so small pans between refreshes stay fully
// covered without a redraw.
const EDGE_SNAPSHOT_MS = 160;
const EDGE_SNAPSHOT_MARGIN = 0.25;

export interface EdgeSnapshotView {
  s: number;
  tx: number;
  ty: number;
}

export interface EdgeSnapshotSize {
  w: number;
  h: number;
  dpr: number;
}

export interface EdgeSnapshotCache {
  // View + backing-store size at capture time.
  s: number;
  tx: number;
  ty: number;
  mainW: number;
  mainH: number;
  dpr: number;
  // Extra device pixels the offscreen canvas carries beyond mainW/mainH
  // (split evenly on both sides of each dimension).
  marginW: number;
  marginH: number;
  stamp: number;
}

// Pure so it's unit-testable without a 2D context (jsdom has none).
// Decides whether `draw()` must re-stroke the offscreen snapshot before
// blitting it, or whether the cached bitmap still covers what's about
// to be drawn.
export function edgeSnapshotStale(
  cache: EdgeSnapshotCache | null,
  view: EdgeSnapshotView,
  size: EdgeSnapshotSize,
  now: number
): boolean {
  if (!cache || !(cache.s > 0)) return true;
  if (cache.mainW !== size.w || cache.mainH !== size.h || cache.dpr !== size.dpr) {
    return true;
  }
  if (now - cache.stamp > EDGE_SNAPSHOT_MS) return true;
  // Coverage: map the current viewport's four corners back into the
  // snapshot's own pixel space (the inverse of the blit transform in
  // `blitEdgeSnapshot`) and check they still land inside the bitmap
  // the snapshot actually stroked. A pan or zoom large enough to exit
  // that margin needs a fresh stroke even though the snapshot is young.
  const scaleRatio = view.s / cache.s;
  const dx =
    cache.dpr * view.tx - scaleRatio * (cache.dpr * cache.tx + cache.marginW / 2);
  const dy =
    cache.dpr * view.ty - scaleRatio * (cache.dpr * cache.ty + cache.marginH / 2);
  const ox0 = (0 - dx) / scaleRatio;
  const ox1 = (size.w - dx) / scaleRatio;
  const oy0 = (0 - dy) / scaleRatio;
  const oy1 = (size.h - dy) / scaleRatio;
  const offW = cache.mainW + cache.marginW;
  const offH = cache.mainH + cache.marginH;
  if (ox0 < 0 || oy0 < 0 || ox1 > offW || oy1 > offH) return true;
  return false;
}

// Offscreen edge-snapshot helpers. Module-scoped (not component
// closures) and parameterized by ref objects: `draw()` below is a
// `useCallback` created once (its only dependency, `readView`, never
// changes), so anything it calls must be stable across renders too —
// these never close over component state, only over the ref objects
// passed in, so there is nothing for them to go stale against.

function ensureEdgeCanvas(
  ref: { current: HTMLCanvasElement | null },
  w: number,
  h: number
): CanvasRenderingContext2D | null {
  let el = ref.current;
  if (!el) {
    el = document.createElement("canvas");
    ref.current = el;
  }
  if (el.width !== w || el.height !== h) {
    el.width = w;
    el.height = h;
  }
  return el.getContext("2d");
}

function refreshEdgeSnapshot(
  canvasRef: { current: HTMLCanvasElement | null },
  cacheRef: { current: EdgeSnapshotCache | null },
  e: FarZoomEdges,
  view: EdgeSnapshotView,
  size: EdgeSnapshotSize,
  now: number
) {
  const marginW = size.w * EDGE_SNAPSHOT_MARGIN;
  const marginH = size.h * EDGE_SNAPSHOT_MARGIN;
  const offW = Math.round(size.w + marginW);
  const offH = Math.round(size.h + marginH);
  const offCtx = ensureEdgeCanvas(canvasRef, offW, offH);
  if (!offCtx) return;
  offCtx.setTransform(1, 0, 0, 1, 0, 0);
  offCtx.clearRect(0, 0, offW, offH);
  // Same canvas-space coordinates as the live view, just shifted by
  // half the margin so the extra bitmap area surrounds the current
  // viewport on every side.
  offCtx.setTransform(
    size.dpr * view.s,
    0,
    0,
    size.dpr * view.s,
    size.dpr * view.tx + marginW / 2,
    size.dpr * view.ty + marginH / 2
  );
  offCtx.strokeStyle = EDGE_COLOR;
  offCtx.lineWidth = 1 / view.s;
  offCtx.globalAlpha = Math.max(0.12, Math.min(0.5, view.s * 3));
  offCtx.beginPath();
  const { xy, starts, count } = e;
  for (let i = 0; i < count; i++) {
    const from = starts[i];
    const to = starts[i + 1];
    if (to - from < 4) continue;
    offCtx.moveTo(xy[from], xy[from + 1]);
    for (let p = from + 2; p < to; p += 2) offCtx.lineTo(xy[p], xy[p + 1]);
  }
  offCtx.stroke();
  offCtx.globalAlpha = 1;
  cacheRef.current = {
    s: view.s,
    tx: view.tx,
    ty: view.ty,
    mainW: size.w,
    mainH: size.h,
    dpr: size.dpr,
    marginW,
    marginH,
    stamp: now,
  };
}

// Blit the cached bitmap onto the live canvas with one `drawImage`,
// composing (current view) ∘ (snapshot view)⁻¹ into a single affine
// transform. Pixel-exact for a pure pan since the last refresh;
// slightly scaled (and therefore slightly blurred) mid-zoom until the
// next refresh re-strokes crisp — imperceptible at far-zoom scales.
function blitEdgeSnapshot(
  canvasRef: { current: HTMLCanvasElement | null },
  cacheRef: { current: EdgeSnapshotCache | null },
  ctx: CanvasRenderingContext2D,
  view: EdgeSnapshotView
) {
  const cache = cacheRef.current;
  const el = canvasRef.current;
  if (!cache || !el) return;
  const scaleRatio = view.s / cache.s;
  const dx =
    cache.dpr * view.tx - scaleRatio * (cache.dpr * cache.tx + cache.marginW / 2);
  const dy =
    cache.dpr * view.ty - scaleRatio * (cache.dpr * cache.ty + cache.marginH / 2);
  ctx.setTransform(scaleRatio, 0, 0, scaleRatio, dx, dy);
  ctx.drawImage(el, 0, 0);
}

export const FarZoomCanvas = forwardRef<
  FarZoomCanvasHandle,
  FarZoomCanvasProps
>(function FarZoomCanvas({ active, dots, edges, focus, readView }, ref) {
  const elRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  // Backing-store size in device pixels, kept in sync by a
  // ResizeObserver. Written to canvas.width/height only when it actually
  // changes — assigning either one clears the canvas.
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  // Mirrors of the props the draw loop reads. `draw()` is called from
  // the parent's rAF path, which can outlive the render that produced a
  // given prop value, so it must never close over a stale one.
  const dataRef = useRef({ active, dots, edges, focus });

  // Offscreen edge snapshot. `edgeCanvasElRef` is never attached to the
  // DOM — it exists purely as a bitmap `draw()` strokes into and blits
  // from.
  const edgeCacheRef = useRef<EdgeSnapshotCache | null>(null);
  const edgeCanvasElRef = useRef<HTMLCanvasElement | null>(null);

  const draw = useCallback(() => {
    const d = dataRef.current;
    const ctx = ctxRef.current;
    if (!ctx || !d.active || !d.dots) return;
    const { w, h, dpr } = sizeRef.current;
    if (w === 0 || h === 0) return;
    const { s, tx, ty } = readView();
    if (!(s > 0)) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Connectors first, so dots sit on top of them. Blitted from the
    // offscreen snapshot (see the module doc comment above
    // `edgeSnapshotStale`) instead of re-stroked every frame — this
    // sets and uses its own transform, so it must run before the
    // canvas-space transform below is established.
    const e = d.edges;
    if (e && e.count > 0) {
      const view = { s, tx, ty };
      const size = { w, h, dpr };
      const now = performance.now();
      if (edgeSnapshotStale(edgeCacheRef.current, view, size, now)) {
        refreshEdgeSnapshot(edgeCanvasElRef, edgeCacheRef, e, view, size, now);
      }
      blitEdgeSnapshot(edgeCanvasElRef, edgeCacheRef, ctx, view);
    }

    // Canvas coordinates from here on: identical to the coordinate
    // space the DOM card layer uses, so nothing downstream has to know
    // about devicePixelRatio or the pan offset.
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * tx, dpr * ty);

    // Dots, batched by draw class: six `rect` paths and six fills for
    // the whole tree, rather than 13k individual fillRect calls.
    const { xy, cls, count } = d.dots;
    // Never let a card collapse below one device pixel — at full-tree
    // fit an honest 210×70 rect is ~4×1.4 px and the vertical edge
    // rounds away, which reads as horizontal scan lines rather than
    // as people.
    const cw = Math.max(SLOT.CARD_W, 1.5 / s);
    const ch = Math.max(SLOT.CARD_H, 1.5 / s);
    for (let k = 0; k < 6; k++) {
      let started = false;
      for (let i = 0; i < count; i++) {
        if (cls[i] !== k) continue;
        if (!started) {
          ctx.beginPath();
          started = true;
        }
        ctx.rect(xy[i * 2], xy[i * 2 + 1], cw, ch);
      }
      if (!started) continue;
      ctx.fillStyle = DOT_FILL[k % 3];
      ctx.globalAlpha = k >= 3 ? HIDDEN_ALPHA : 1;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Locator ring for the person in view. At this zoom their card is a
    // speck indistinguishable from 13,000 others, so the ring — drawn at
    // a fixed screen size — is the only thing that answers "where am I".
    if (d.focus) {
      const cx = d.focus.x + SLOT.CARD_W / 2;
      const cy = d.focus.y + SLOT.CARD_H / 2;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2 / s;
      ctx.beginPath();
      ctx.arc(cx, cy, 14 / s, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [readView]);

  useImperativeHandle(ref, () => ({ draw }), [draw]);

  // Size the backing store to the element, in device pixels, and redraw.
  // Declared before the data effect below so that on mount the context
  // exists by the time anything asks for a frame.
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    ctxRef.current = el.getContext("2d");
    const sync = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(el.clientWidth * dpr));
      const h = Math.max(1, Math.round(el.clientHeight * dpr));
      const cur = sizeRef.current;
      if (cur.w === w && cur.h === h && cur.dpr === dpr) return;
      sizeRef.current = { w, h, dpr };
      el.width = w;
      el.height = h;
      draw();
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw]);

  // Publish the current props to the draw loop and repaint. Pan/zoom
  // does NOT come through here — that path is the parent's imperative
  // draw() call, which reads the mirror below rather than a closure, so
  // it can never paint against props from a superseded render.
  useLayoutEffect(() => {
    dataRef.current = { active, dots, edges, focus };
    draw();
  }, [draw, active, dots, edges, focus]);

  return (
    <canvas
      ref={elRef}
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        // Clicks are handled by the viewport, which hit-tests against
        // the same spatial index the DOM layer uses.
        pointerEvents: "none",
        // `visibility`, not `display`. A display:none canvas reports
        // clientWidth 0, so the backing store would be resized to 1×1
        // while hidden and the first frame after entering far mode
        // would paint into it — a blank flash exactly at the handover.
        // Hidden-but-laid-out keeps the ResizeObserver honest.
        visibility: active ? "visible" : "hidden",
      }}
    />
  );
});
