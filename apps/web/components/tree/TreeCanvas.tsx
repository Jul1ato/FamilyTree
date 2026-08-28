"use client";

import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { SLOT } from "@/lib/tree/pedigree-v3/types";

// Canvas renderer for the V6 tree, below LOW_DETAIL_EXIT_SCALE (40%)
// zoom.
//
// A 210×70 person card is a fully legible DOM element near 100% zoom,
// but the DOM stops being a sensible way to draw a family tree well
// before that: each card still costs a div, a style object, a React
// element and a reconciliation pass, and at "iedereen" scale there are
// 13,000 of them. That is the zoom-out meltdown: the browser is asked
// to lay out and composite thousands of elements per cull tick while
// the user is still moving the wheel — and it used to happen twice,
// once at a DOM-simple-card handover and again at a DOM-canvas
// handover, each its own mount/unmount cliff.
//
// This component draws the *entire* tree — every person, every
// connector — into one viewport-sized <canvas>, at whatever level of
// detail the current scale calls for (see the draw ramp below). Cost is
// one clearRect plus a handful of batched path fills, and it is flat in
// the number of people rather than in the number of DOM nodes, so 13k
// renders in about the same time as 1k. Above LOW_DETAIL_EXIT_SCALE the
// parent unmounts this entirely and switches to full DOM PersonCards —
// one handover, one cliff, both ends of it cheap (a few hundred cards).
//
// It deliberately owns no React state and re-renders never during a
// gesture: the parent calls `draw()` imperatively from its per-frame
// transform path (the same place it writes the CSS transform), and
// `draw()` reads the live pan/zoom refs through the `readView` prop.
// React is out of the frame loop entirely.
//
// Skeleton underlay: `dots`/`edges` are built once for the WHOLE tree,
// independent of viewport and of whether this canvas currently owns the
// frame (see FamilyTreeViewerV6's canvasDots/canvasEdges) — so this
// component can paint a full-tree frame at any time, at any scale, for
// free. `setUnderlay(true)` uses that to show this canvas UNDERNEATH the
// DOM card layer during a DOM-band gesture: at scale > LOW_DETAIL_EXIT_SCALE
// the minicard body/stripe/border pass degenerates to a fully pale
// skeleton (blendT clamps to 0), painted at each card's exact final
// position. Any strip the DOM cull hasn't committed to yet then shows a
// pale card shape instead of empty void — no cull timing, however good,
// can fully close that gap on its own (mounting hundreds of PersonCards
// still costs a React commit), so this makes the gap invisible instead.
// `active` and the underlay flag are independent: `active` means this
// canvas OWNS the frame (far-zoom band); the underlay flag means it's
// visible ANYWAY, underneath the DOM layer, without taking over drawing
// duties like the edge snapshot or the focus ring (see `skeleton` in
// `draw()`).

// Below this scale, individual people are visually indistinct specks —
// too small to draw a legible minicard (border/stripe/body would just
// be overdraw noise) and too small to click precisely. At and above it,
// up to LOW_DETAIL_EXIT_SCALE, this canvas draws minicards instead of
// plain dots. FamilyTreeViewerV6 also uses this same constant to decide
// how much slack a canvas-band click/hover hit-test gets — one shared
// value so the two concerns can't silently disagree about where "far"
// starts.
export const FAR_SCALE = 0.15;
// The canvas↔DOM handover band. Below LOW_DETAIL_SCALE: canvas only.
// Above LOW_DETAIL_EXIT_SCALE: DOM PersonCards only. Between them,
// whichever the hysteresis in FamilyTreeViewerV6's `canvasMode`
// currently says. The gap between the two values (not a single
// threshold) exists so a pinch or fling that leaves the scale hovering
// near the boundary doesn't flip the whole render strategy back and
// forth on alternate cull ticks.
export const LOW_DETAIL_SCALE = 0.35;
export const LOW_DETAIL_EXIT_SCALE = 0.4;

export interface TreeCanvasDots {
  // Card top-left positions in canvas coordinates, packed as
  // [x0, y0, x1, y1, …]. Float32 is plenty: layout coordinates are
  // integers under ~10^6 and we draw at ≤40% zoom.
  xy: Float32Array;
  // Draw class per person: 0=M, 1=V, 2=X, +3 when the person is hidden.
  cls: Uint8Array;
  count: number;
}

export interface TreeCanvasEdges {
  // All polyline points, concatenated: [x0, y0, x1, y1, …].
  xy: Float32Array;
  // Start index into `xy` for polyline i, with a trailing sentinel, so
  // polyline i spans [starts[i], starts[i + 1]).
  starts: Uint32Array;
  count: number;
}

export interface TreeCanvasHandle {
  // `force` bypasses the restroke rate limit for one guaranteed-crisp
  // capture — used by the gesture-settle call so a fast interaction
  // never leaves a stale/headroom-blurred snapshot on screen after the
  // user has stopped moving. Every other caller omits it.
  draw: (opts?: { force?: boolean }) => void;
  // Shows (or hides) this canvas as a skeleton underlay beneath the DOM
  // card layer, independent of `active` — see the component doc comment.
  // Idempotent; turning it on repaints synchronously (in case the last
  // frame drawn was from a different band/transform).
  setUnderlay: (on: boolean) => void;
}

interface TreeCanvasProps {
  // When false the canvas is hidden and `draw()` is a no-op, so the
  // parent can keep calling it unconditionally from its frame loop.
  active: boolean;
  dots: TreeCanvasDots | null;
  edges: TreeCanvasEdges | null;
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

// Minicard palette (FAR_SCALE–LOW_DETAIL_EXIT_SCALE band). Same three
// colours the DOM full-detail PersonCard and its predecessor
// LowDetailCard used, so identity is continuous across every handover
// in the pipeline, not just this canvas's own internal one:
//   PALE_BODY   — the full-detail card's near-white body, the blend's
//                 t=0 endpoint (t=1 is DOT_FILL above).
//   STRIPE_FILL — the accent bar. Never blended, at any scale — the DOM
//                 version didn't blend it either, only the body.
//   BORDER_FILL — the full-detail card's hairline border colour.
const PALE_BODY = ["#e6edf6", "#f5e3e9", "#ece9e5"] as const;
const STRIPE_FILL = ["#3a5474", "#8e3a52", "#78716c"] as const;
const BORDER_FILL = ["#cdd9e8", "#e8c8d2", "#d8d3cd"] as const;

// ── OKLab colour mixing ──────────────────────────────────────────────
// Canvas `fillStyle` can't consume a `color-mix()` string, so the
// minicard body blend (see `mixOklab` below) needs the actual OKLab
// math a browser runs internally for `color-mix(in oklab, …)`.
// Reference: Björn Ottosson's OKLab (the same model CSS Color 4 uses).
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}
function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const to255 = (c: number) => Math.max(0, Math.min(255, Math.round(linearToSrgb(c) * 255)));
  return [to255(lr), to255(lg), to255(lb)];
}
// Replicates `color-mix(in oklab, hexA {t*100}%, hexB)`: t=1 → hexA,
// t=0 → hexB. Called a handful of times per frame (once per draw
// class, not per node — see the batching in `draw()` below), so the
// transcendental-heavy OKLab round-trip is nowhere near the hot path.
export function mixOklab(hexA: string, hexB: string, t: number): string {
  const [L1, a1, b1] = rgbToOklab(...hexToRgb(hexA));
  const [L2, a2, b2] = rgbToOklab(...hexToRgb(hexB));
  const [r, g, b] = oklabToRgb(L1 * t + L2 * (1 - t), a1 * t + a2 * (1 - t), b1 * t + b2 * (1 - t));
  return `rgb(${r},${g},${b})`;
}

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
// into an offscreen snapshot and every frame just blits that snapshot
// with one `drawImage`, scaled/translated to the live transform.
//
// `draw()` ALWAYS blits whatever snapshot it has, every frame — that
// call is cheap (one drawImage) regardless of how stale the bitmap is.
// Restroking is the expensive part, so it is rate-limited to at most
// once every `EDGE_SNAPSHOT_MS`, independent of *why* a restroke was
// requested. That independence is the fix for the original version of
// this cache: it treated "the live viewport has panned/zoomed outside
// the captured bitmap's margin" as an immediate, unrate-limited
// restroke trigger, which is true on nearly every frame during a fast
// continuous zoom — a synchronous ~79k-point restroke per frame, i.e.
// exactly the jank this cache exists to avoid. Now a broken-coverage
// frame arriving inside the rate-limit window just blits the
// not-fully-covering bitmap as-is (a briefly lineless or slightly
// blurred periphery, ≤`EDGE_SNAPSHOT_MS`, at wash alpha — imperceptible
// in practice) instead of paying the stroke cost.
//
// Two things make that brief mismatch rare in the first place:
//   - `EDGE_SNAPSHOT_CAPTURE_HEADROOM`: every restroke captures at a
//     *smaller* scale than the live view at that instant, so the same
//     margin buys more canvas-space coverage — a zoom-out gesture has
//     to travel further before it outruns the bitmap.
//   - `EDGE_SNAPSHOT_LOW_COVERAGE`: a restroke is requested once the
//     live viewport has used up this fraction of the margin's buffer,
//     not only once it has fully exited it — so normal-speed panning
//     tops the buffer up before it actually runs out.
// The snapshot canvas itself is oversized by `EDGE_SNAPSHOT_MARGIN` so
// small pans between refreshes stay fully covered without a redraw.
// Exported (rather than kept as file-private magic numbers) so the unit
// tests assert against the same values this policy actually runs with.
export const EDGE_SNAPSHOT_MS = 160;
export const EDGE_SNAPSHOT_MARGIN = 0.25;
export const EDGE_SNAPSHOT_CAPTURE_HEADROOM = 0.7;
export const EDGE_SNAPSHOT_LOW_COVERAGE = 0.25;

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

// Fraction of the captured margin still buffering the live viewport, on
// its tightest side: 1 = the view hasn't moved since capture, 0 = the
// viewport's edge exactly touches the captured bitmap's edge, negative
// = coverage is already broken (part of the live viewport maps outside
// the bitmap and would blit blank). Maps the viewport's four corners
// back into the snapshot's own pixel space — the inverse of the blit
// transform in `blitEdgeSnapshot` — and compares each to how much
// margin that side originally had (`marginW/2` / `marginH/2`, since the
// margin is split evenly on both sides).
function edgeSnapshotCoverage(
  cache: EdgeSnapshotCache,
  view: EdgeSnapshotView,
  size: EdgeSnapshotSize
): number {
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
  const halfW = cache.marginW / 2;
  const halfH = cache.marginH / 2;
  return Math.min(
    ox0 / halfW,
    (offW - ox1) / halfW,
    oy0 / halfH,
    (offH - oy1) / halfH
  );
}

export interface EdgeSnapshotPlan {
  // Whether a cached bitmap exists to blit this frame. False only when
  // there is no cache yet, or the backing-store geometry just changed
  // (a stale-sized bitmap would blit distorted) — both one-off cases,
  // never a per-frame cost.
  blit: boolean;
  // Whether to pay for a fresh stroke before blitting.
  restroke: boolean;
}

// Pure so it's unit-testable without a 2D context (jsdom has none).
// Decides what `draw()` should do this frame — see the policy
// explanation in the comment above `EDGE_SNAPSHOT_MS`. `force` bypasses
// the rate limit (the gesture-settle call).
export function edgeSnapshotPlan(
  cache: EdgeSnapshotCache | null,
  view: EdgeSnapshotView,
  size: EdgeSnapshotSize,
  now: number,
  force = false
): EdgeSnapshotPlan {
  if (!cache || !(cache.s > 0)) return { blit: false, restroke: true };
  const sizeChanged =
    cache.mainW !== size.w || cache.mainH !== size.h || cache.dpr !== size.dpr;
  if (sizeChanged) return { blit: false, restroke: true };
  if (force) return { blit: true, restroke: true };
  if (now - cache.stamp < EDGE_SNAPSHOT_MS) return { blit: true, restroke: false };
  const coverage = edgeSnapshotCoverage(cache, view, size);
  return { blit: true, restroke: coverage < EDGE_SNAPSHOT_LOW_COVERAGE };
}

// Pure. Every restroke captures at a smaller scale than the live view
// (see `EDGE_SNAPSHOT_CAPTURE_HEADROOM`), re-centred on the same
// canvas-space point the viewport is currently centred on — the same
// "zoom around a fixed screen point" algebra as the interactive
// wheel-zoom anchor, just anchored on the viewport centre instead of
// the cursor. Solving `(cx - dpr·tx)/(dpr·s) = (cx - dpr·tx2)/(dpr·s2)`
// for `tx2` (cancel the shared `dpr`) gives the formula below.
export function computeCaptureView(
  view: EdgeSnapshotView,
  size: EdgeSnapshotSize,
  headroom: number
): EdgeSnapshotView {
  const cx = size.w / (2 * size.dpr);
  const cy = size.h / (2 * size.dpr);
  const ratio = headroom; // s2 / view.s, since s2 = view.s * headroom
  return {
    s: view.s * headroom,
    tx: cx - (cx - view.tx) * ratio,
    ty: cy - (cy - view.ty) * ratio,
  };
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
  e: TreeCanvasEdges,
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
  // Ramps up to ~0.9 by LOW_DETAIL_EXIT_SCALE (0.4·2.25 = 0.9) instead
  // of capping at 0.5 forever — the SVG edge layer that takes over
  // above that threshold draws at effectively full opacity, and capping
  // this wash well below that made the canvas→SVG handover read as a
  // visible pop in line weight, not just a card-rendering change.
  offCtx.globalAlpha = Math.max(0.12, Math.min(0.9, view.s * 2.25));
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

export const TreeCanvas = forwardRef<
  TreeCanvasHandle,
  TreeCanvasProps
>(function TreeCanvas({ active, dots, edges, focus, readView }, ref) {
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
  // Skeleton-underlay flag — see `setUnderlay`/the component doc comment.
  // A ref (not state) because it's flipped from the parent's imperative
  // gesture handlers, at input rate, and must never trigger a React
  // render of this always-mounted component.
  const underlayRef = useRef(false);

  // Offscreen edge snapshot. `edgeCanvasElRef` is never attached to the
  // DOM — it exists purely as a bitmap `draw()` strokes into and blits
  // from.
  const edgeCacheRef = useRef<EdgeSnapshotCache | null>(null);
  const edgeCanvasElRef = useRef<HTMLCanvasElement | null>(null);
  // Identity of the `edges` prop last drawn, so the data effect below
  // can tell "new layout" apart from "same layout, something else
  // changed" — see the comment on that effect for why the distinction
  // matters.
  const prevEdgesRef = useRef<TreeCanvasEdges | null>(null);

  const draw = useCallback((opts?: { force?: boolean }) => {
    const d = dataRef.current;
    const ctx = ctxRef.current;
    if (!ctx || (!d.active && !underlayRef.current) || !d.dots) return;
    const { w, h, dpr } = sizeRef.current;
    if (w === 0 || h === 0) return;
    const { s, tx, ty } = readView();
    if (!(s > 0)) return;
    // Underlay-only frame (this canvas doesn't own the frame, it's just
    // visible underneath the DOM layer): skip the edge-snapshot pass (at
    // DOM-band scale its margin covers little of the canvas, so it would
    // restroke often for a layer the SVG edges already draw with their
    // own lookahead) and the focus ring (the focused DOM card draws its
    // own halo; near the band boundary this ring would peek past the
    // card body). The node/stripe/border passes below need no change —
    // at DOM-band scale `blendT` already clamps to 0, painting fully pale
    // card-shaped skeletons at each card's exact final position.
    const skeleton = !d.active;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Connectors first, so dots sit on top of them. Blitted from the
    // offscreen snapshot (see the module doc comment above
    // `EDGE_SNAPSHOT_MS`) instead of re-stroked every frame — this sets
    // and uses its own transform, so it must run before the
    // canvas-space transform below is established.
    const e = d.edges;
    if (!skeleton && e && e.count > 0) {
      const view = { s, tx, ty };
      const size = { w, h, dpr };
      const now = performance.now();
      const plan = edgeSnapshotPlan(
        edgeCacheRef.current,
        view,
        size,
        now,
        opts?.force ?? false
      );
      if (plan.restroke) {
        const captureView = computeCaptureView(
          view,
          size,
          EDGE_SNAPSHOT_CAPTURE_HEADROOM
        );
        refreshEdgeSnapshot(edgeCanvasElRef, edgeCacheRef, e, captureView, size, now);
      }
      if (plan.blit) {
        blitEdgeSnapshot(edgeCanvasElRef, edgeCacheRef, ctx, view);
      }
    }

    // Canvas coordinates from here on: identical to the coordinate
    // space the DOM card layer uses, so nothing downstream has to know
    // about devicePixelRatio or the pan offset.
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * tx, dpr * ty);

    // Dots/minicards, batched by draw class: at most 6 `rect`/`roundRect`
    // paths and 6 fills per pass for the whole tree, rather than one
    // draw call per person — flat cost regardless of tree size.
    const { xy, cls, count } = d.dots;
    // Never let a card collapse below one device pixel — at full-tree
    // fit an honest 210×70 rect is ~4×1.4 px and the vertical edge
    // rounds away, which reads as horizontal scan lines rather than
    // as people.
    const cw = Math.max(SLOT.CARD_W, 1.5 / s);
    const ch = Math.max(SLOT.CARD_H, 1.5 / s);
    // Below FAR_SCALE: today's plain saturated dot, unchanged — too
    // small for a border or stripe to read as anything but noise.
    // FAR_SCALE up to LOW_DETAIL_EXIT_SCALE: a "minicard" — the body
    // blends from the dot hue toward the pale full-detail colour
    // (mirrors the ramp the DOM low-detail card used to compute as a
    // `color-mix(in oklab, …)` CSS custom property; see `mixOklab`
    // above for why this canvas can't just reuse that string), plus a
    // solid leading-edge stripe and a hairline border in the same hues
    // PersonCard's own accent bar and border use.
    const minicard = s >= FAR_SCALE;
    const blendT = minicard
      ? Math.min(
          1,
          Math.max(0, (LOW_DETAIL_EXIT_SCALE - s) / (LOW_DETAIL_EXIT_SCALE - FAR_SCALE))
        )
      : 1;
    const canRound = typeof ctx.roundRect === "function";
    // CARD_W/CARD_H are ≥140/≥47 throughout this whole band (the 1.5/s
    // floor only matters below FAR_SCALE), so this radius is never
    // asked to exceed half the rect — the clamp is defensive, not load
    // -bearing at today's constants.
    const radius = Math.min(4, cw / 2, ch / 2);
    const bodyPath = (x: number, y: number) => {
      if (canRound) ctx.roundRect(x, y, cw, ch, radius);
      else ctx.rect(x, y, cw, ch);
    };

    for (let k = 0; k < 6; k++) {
      let started = false;
      for (let i = 0; i < count; i++) {
        if (cls[i] !== k) continue;
        if (!started) {
          ctx.beginPath();
          started = true;
        }
        bodyPath(xy[i * 2], xy[i * 2 + 1]);
      }
      if (!started) continue;
      const g = k % 3;
      ctx.fillStyle = minicard ? mixOklab(DOT_FILL[g], PALE_BODY[g], blendT) : DOT_FILL[g];
      ctx.globalAlpha = k >= 3 ? HIDDEN_ALPHA : 1;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (minicard) {
      // Leading-edge stripe. Never blended — the DOM version didn't
      // blend it either, only the body.
      const stripeW = Math.min(3, cw);
      for (let k = 0; k < 6; k++) {
        let started = false;
        for (let i = 0; i < count; i++) {
          if (cls[i] !== k) continue;
          if (!started) {
            ctx.beginPath();
            started = true;
          }
          ctx.rect(xy[i * 2], xy[i * 2 + 1], stripeW, ch);
        }
        if (!started) continue;
        ctx.fillStyle = STRIPE_FILL[k % 3];
        ctx.globalAlpha = k >= 3 ? HIDDEN_ALPHA : 1;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Border. Literal 1 canvas unit, matching the DOM version's plain
      // (non-zoom-compensated) `1px solid` — it shrinks with the card
      // at low scale exactly like a real CSS border under the
      // ancestor's `scale()` transform would, unlike the connector wash
      // above, which deliberately stays crisp at every zoom.
      ctx.lineWidth = 1;
      for (let k = 0; k < 6; k++) {
        let started = false;
        for (let i = 0; i < count; i++) {
          if (cls[i] !== k) continue;
          if (!started) {
            ctx.beginPath();
            started = true;
          }
          bodyPath(xy[i * 2], xy[i * 2 + 1]);
        }
        if (!started) continue;
        ctx.strokeStyle = BORDER_FILL[k % 3];
        ctx.globalAlpha = k >= 3 ? HIDDEN_ALPHA : 1;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Locator ring for the person in view. At this zoom their card is a
    // speck indistinguishable from 13,000 others, so the ring — drawn at
    // a fixed screen size — is the only thing that answers "where am I".
    if (!skeleton && d.focus) {
      const cx = d.focus.x + SLOT.CARD_W / 2;
      const cy = d.focus.y + SLOT.CARD_H / 2;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2 / s;
      ctx.beginPath();
      ctx.arc(cx, cy, 14 / s, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [readView]);

  // Single writer of the element's visibility — imperative, like
  // `writeTransform`/`writeCursor` elsewhere in this pipeline, so a
  // React re-render (e.g. the `active` prop flipping) can never race an
  // in-gesture `setUnderlay` call and clobber it. See the JSX below:
  // `visibility` is deliberately NOT in that style object.
  const writeVisibility = useCallback(() => {
    const el = elRef.current;
    if (!el) return;
    el.style.visibility = dataRef.current.active || underlayRef.current ? "visible" : "hidden";
  }, []);

  const setUnderlay = useCallback(
    (on: boolean) => {
      if (underlayRef.current === on) return;
      underlayRef.current = on;
      writeVisibility();
      // Turning ON: the backing store may still hold a stale frame from
      // whichever band/transform last drew into it (this canvas doesn't
      // repaint while hidden-and-inactive) — repaint synchronously so the
      // first visible frame is never stale.
      if (on) draw();
    },
    [writeVisibility, draw]
  );

  useImperativeHandle(ref, () => ({ draw, setUnderlay }), [draw, setUnderlay]);

  // Size the backing store to the element, in device pixels, and redraw.
  // Declared before the data effect below so that on mount the context
  // exists by the time anything asks for a frame.
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    ctxRef.current = el.getContext("2d");
    const sync = () => {
      // Clamp the backing store to 2× on 3× phones: at dot/minicard
      // sizes the third device pixel is invisible, and it costs ~2.25×
      // the fill and memory on exactly the hardware with the least of
      // both. All the transform math divides by this same stored dpr,
      // so a clamped value stays self-consistent.
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    // devicePixelRatio has no change event of its own, and the
    // ResizeObserver above only fires on a CSS-size change — so moving
    // the window to a monitor with a different dpr, with no size
    // change, left the backing store sized for the old one. A
    // `matchMedia` query on the current dpr fires once when it stops
    // matching; re-subscribing each time keeps tracking whatever the
    // new dpr is. (No standalone `devicePixelRatio` change event exists
    // on the platform — this is the standard workaround.) Guarded: jsdom
    // (the component's test environment) has no `matchMedia` at all —
    // this is a best-effort enhancement, not something to crash without.
    let mq: MediaQueryList | null = null;
    const canTrackDpr = typeof window.matchMedia === "function";
    const onDprChange = () => {
      sync();
      trackDpr();
    };
    const trackDpr = () => {
      mq?.removeEventListener("change", onDprChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener("change", onDprChange);
    };
    if (canTrackDpr) trackDpr();
    return () => {
      ro.disconnect();
      mq?.removeEventListener("change", onDprChange);
    };
  }, [draw]);

  // Publish the current props to the draw loop and repaint. Pan/zoom
  // does NOT come through here — that path is the parent's imperative
  // draw() call, which reads the mirror below rather than a closure, so
  // it can never paint against props from a superseded render.
  //
  // A plain unforced `draw()` on every prop change used to blit the
  // WRONG bitmap when `edges` itself changed (a focus/mode switch that
  // produces a brand-new layout): the offscreen edge snapshot is
  // rate-limited to one restroke per `EDGE_SNAPSHOT_MS` regardless of
  // why it was requested, so a change landing inside that window just
  // blitted the previous layout's stale connector bitmap over the new
  // layout's freshly-drawn dots — lines pointing at cards that had
  // since moved or vanished. Forcing a restroke specifically when the
  // `edges` identity changes (not on every draw — that would reintroduce
  // the per-frame stroke jank the cache exists to avoid) guarantees the
  // very first frame of a new layout always shows that layout's own
  // connectors.
  useLayoutEffect(() => {
    dataRef.current = { active, dots, edges, focus };
    // Runs on mount and on every `active` flip, pre-paint — so a
    // canvas/DOM band crossing and the underlay's own on/off calls can
    // never land in different frames from each other.
    writeVisibility();
    const edgesChanged = prevEdgesRef.current !== edges;
    prevEdgesRef.current = edges;
    draw(edgesChanged ? { force: true } : undefined);
  }, [draw, writeVisibility, active, dots, edges, focus]);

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
        // `visibility`, not `display`, when hidden. A display:none canvas
        // reports clientWidth 0, so the backing store would be resized to
        // 1×1 while hidden and the first frame after entering far mode
        // (or after an underlay turns on) would paint into it — a blank
        // flash exactly at the handover. Hidden-but-laid-out keeps the
        // ResizeObserver honest.
        //
        // Deliberately NOT set here. `active` flipping is a React prop
        // change, but `setUnderlay` is an imperative, input-rate call
        // from the parent's gesture handlers — if this were a plain style
        // value, the next React re-render (e.g. `active` itself changing)
        // would diff it back to whatever `active` says and silently
        // clobber an in-gesture `setUnderlay(true)`. `writeVisibility` is
        // the single writer of this property; see its definition and the
        // layout effect that calls it on every `active` flip.
      }}
    />
  );
});
