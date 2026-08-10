// Unit tests for TreeCanvas's pure helpers. No 2D context involved
// (jsdom has none) — the actual canvas draw calls are exercised only by
// real browser use. Covers:
//   - the edge-snapshot policy (WHETHER draw() blits its cached
//     connector bitmap and WHETHER it pays for a fresh stroke first)
//   - `mixOklab`, the minicard body-blend colour math
import { describe, it, expect } from "vitest";
import {
  edgeSnapshotPlan,
  computeCaptureView,
  mixOklab,
  EDGE_SNAPSHOT_MS,
  EDGE_SNAPSHOT_LOW_COVERAGE,
  EDGE_SNAPSHOT_CAPTURE_HEADROOM,
  type EdgeSnapshotCache,
} from "@/components/tree/TreeCanvas";

// A snapshot captured with s=1, tx=0, ty=0 against a 1000×800 backing
// store (dpr 2) and a 25% margin — 250×200 device px of extra bitmap
// split evenly on every side (125/100 px of buffer per side).
const BASE_CACHE: EdgeSnapshotCache = {
  s: 1,
  tx: 0,
  ty: 0,
  mainW: 1000,
  mainH: 800,
  dpr: 2,
  marginW: 250,
  marginH: 200,
  stamp: 1000,
};
const SIZE = { w: 1000, h: 800, dpr: 2 };

describe("edgeSnapshotPlan", () => {
  it("no cache yet: nothing to blit, must restroke", () => {
    expect(edgeSnapshotPlan(null, { s: 1, tx: 0, ty: 0 }, SIZE, 1000)).toEqual({
      blit: false,
      restroke: true,
    });
  });

  it("backing-store size change: nothing to blit (stale geometry), must restroke — regardless of age", () => {
    expect(
      edgeSnapshotPlan(
        BASE_CACHE,
        { s: 1, tx: 0, ty: 0 },
        { w: 1200, h: 800, dpr: 2 },
        1000 // same instant as capture — age alone would say "fresh"
      )
    ).toEqual({ blit: false, restroke: true });
    expect(
      edgeSnapshotPlan(
        BASE_CACHE,
        { s: 1, tx: 0, ty: 0 },
        { w: 1000, h: 800, dpr: 3 },
        1000
      )
    ).toEqual({ blit: false, restroke: true });
  });

  it("force bypasses the rate limit even immediately after capture", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 0, ty: 0 }, SIZE, 1001, true)
    ).toEqual({ blit: true, restroke: true });
  });

  // The behavior this whole rewrite exists for: the OLD staleness check
  // treated a coverage break as an unrate-limited restroke trigger, so
  // a fast continuous zoom-out re-triggered a ~79k-point restroke on
  // literally every frame. tx=100 here fully exits the cache's margin
  // (ox0 = 125 - 2·100 = -75 < 0 — coverage is negative, i.e. broken by
  // the old boolean definition too) — but arriving 100ms after capture,
  // well inside EDGE_SNAPSHOT_MS, it must NOT force a restroke. It
  // still blits (the not-fully-covering bitmap, briefly) rather than
  // blitting nothing.
  it("rate limit wins over a fully broken coverage: blits without restroking", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 100, ty: 0 }, SIZE, 1100)
    ).toEqual({ blit: true, restroke: false });
  });

  it("once the rate limit clears, that same broken coverage does trigger a restroke", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 100, ty: 0 }, SIZE, 1161)
    ).toEqual({ blit: true, restroke: true });
    // One ms short of the window: still rate-limited.
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 100, ty: 0 }, SIZE, 1159)
    ).toEqual({ blit: true, restroke: false });
  });

  // Pre-emptive top-up: tx=40 leaves the tightest side (left) at
  // remaining fraction 1 - 40/62.5 = 0.36 of its original buffer — the
  // viewport has NOT exited the bitmap (ox0 = 125 - 80 = 45 ≥ 0), and
  // 0.36 is still above EDGE_SNAPSHOT_LOW_COVERAGE (0.25), so once the
  // rate limit has cleared this still does not need a restroke.
  it("past the rate limit but coverage still comfortably above the low-coverage floor: no restroke", () => {
    expect(EDGE_SNAPSHOT_LOW_COVERAGE).toBe(0.25);
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 40, ty: 0 }, SIZE, 1200)
    ).toEqual({ blit: true, restroke: false });
  });

  // tx=50 leaves the same side at 1 - 50/62.5 = 0.2 — still technically
  // covering (ox0 = 125 - 100 = 25 ≥ 0; the OLD boolean check would call
  // this "not stale") but below the 0.25 floor. This is the pre-emptive
  // trigger that has no equivalent in the old broken/not-broken check:
  // top up the buffer before a bit more panning actually breaks it.
  it("past the rate limit and coverage below the low-coverage floor (but not yet fully broken): restrokes", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 50, ty: 0 }, SIZE, 1200)
    ).toEqual({ blit: true, restroke: true });
  });

  it("a zoom-out large enough to exceed the snapshot's extent restrokes once the rate limit clears", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 0.5, tx: 0, ty: 0 }, SIZE, 1200)
    ).toEqual({ blit: true, restroke: true });
  });

  it("a static view (identical to capture) never needs a restroke, however old", () => {
    expect(
      edgeSnapshotPlan(BASE_CACHE, { s: 1, tx: 0, ty: 0 }, SIZE, 50_000)
    ).toEqual({ blit: true, restroke: false });
  });
});

describe("computeCaptureView", () => {
  it("headroom=1 is the identity transform", () => {
    const view = { s: 1.3, tx: 37, ty: -12 };
    const size = { w: 1000, h: 800, dpr: 2 };
    const captured = computeCaptureView(view, size, 1);
    expect(captured.s).toBeCloseTo(view.s);
    expect(captured.tx).toBeCloseTo(view.tx);
    expect(captured.ty).toBeCloseTo(view.ty);
  });

  it("worked example at the production headroom constant", () => {
    const view = { s: 1, tx: 40, ty: -15 };
    const size = { w: 1000, h: 800, dpr: 2 };
    const captured = computeCaptureView(view, size, EDGE_SNAPSHOT_CAPTURE_HEADROOM);
    expect(captured.s).toBeCloseTo(0.7);
    expect(captured.tx).toBeCloseTo(103);
    expect(captured.ty).toBeCloseTo(49.5);
  });

  // The property the doc comment claims: re-centring on a smaller scale
  // must not shift what canvas-space point sits under the viewport
  // centre. Verified by mapping the viewport-centre screen point back
  // to canvas space under both transforms and checking they agree —
  // the same round-trip `draw()`/`blitEdgeSnapshot` rely on elsewhere.
  it("keeps the canvas-space point under the viewport centre invariant, for arbitrary views", () => {
    const cases = [
      { view: { s: 1, tx: 0, ty: 0 }, size: { w: 1000, h: 800, dpr: 2 } },
      { view: { s: 2.4, tx: -530, ty: 210 }, size: { w: 1440, h: 900, dpr: 2 } },
      { view: { s: 0.05, tx: 12000, ty: -4000 }, size: { w: 800, h: 600, dpr: 1 } },
    ];
    for (const { view, size } of cases) {
      const captured = computeCaptureView(view, size, EDGE_SNAPSHOT_CAPTURE_HEADROOM);
      const canvasXAt = (v: typeof view) =>
        (size.w / 2 - size.dpr * v.tx) / (size.dpr * v.s);
      const canvasYAt = (v: typeof view) =>
        (size.h / 2 - size.dpr * v.ty) / (size.dpr * v.s);
      expect(canvasXAt(captured)).toBeCloseTo(canvasXAt(view), 6);
      expect(canvasYAt(captured)).toBeCloseTo(canvasYAt(view), 6);
      expect(captured.s).toBeCloseTo(view.s * EDGE_SNAPSHOT_CAPTURE_HEADROOM);
    }
  });
});

describe("policy constants", () => {
  it("documents the values the rest of this suite assumes", () => {
    expect(EDGE_SNAPSHOT_MS).toBe(160);
    expect(EDGE_SNAPSHOT_CAPTURE_HEADROOM).toBe(0.7);
    expect(EDGE_SNAPSHOT_LOW_COVERAGE).toBe(0.25);
  });
});

describe("mixOklab", () => {
  // Parses this module's own `rgb(r,g,b)` output — never hand-rolled
  // against a different format, so a parsing bug can't silently mask a
  // math bug.
  function parseRgb(s: string): [number, number, number] {
    const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(s);
    if (!m) throw new Error(`not an rgb() string: ${s}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  it("mixing a colour with itself returns that colour, at any t", () => {
    for (const hex of ["#6b87a8", "#b07186", "#a29b94", "#000000", "#ffffff"]) {
      for (const t of [0, 0.3, 0.5, 1]) {
        const [r, g, b] = parseRgb(mixOklab(hex, hex, t));
        const [er, eg, eb] = [
          parseInt(hex.slice(1, 3), 16),
          parseInt(hex.slice(3, 5), 16),
          parseInt(hex.slice(5, 7), 16),
        ];
        // Round-trip through OKLab and back is not bit-exact — within a
        // couple of 8-bit levels is "the same colour" for a fill style.
        expect(Math.abs(r - er)).toBeLessThanOrEqual(2);
        expect(Math.abs(g - eg)).toBeLessThanOrEqual(2);
        expect(Math.abs(b - eb)).toBeLessThanOrEqual(2);
      }
    }
  });

  it("t=1 is entirely hexA, t=0 is entirely hexB", () => {
    const A = "#6b87a8";
    const B = "#e6edf6";
    const atA = parseRgb(mixOklab(A, B, 1));
    const atB = parseRgb(mixOklab(A, B, 0));
    expect(atA).toEqual([
      parseInt(A.slice(1, 3), 16),
      parseInt(A.slice(3, 5), 16),
      parseInt(A.slice(5, 7), 16),
    ]);
    expect(atB).toEqual([
      parseInt(B.slice(1, 3), 16),
      parseInt(B.slice(3, 5), 16),
      parseInt(B.slice(5, 7), 16),
    ]);
  });

  // OKLab's perceptual midpoint between black and white is noticeably
  // darker than the naive sRGB-byte average (127,127,127) — mixing
  // lightness linearly in a perceptual space is the whole reason
  // `color-mix(in oklab, …)` exists instead of plain `color-mix(in
  // srgb, …)`. Asserting "darker than 115" (not a precise value this
  // suite would have to derive by hand) is enough to prove the
  // implementation is actually doing OKLab work, not degenerating to a
  // byte lerp.
  it("black/white midpoint is darker than a naive sRGB average (proves this is OKLab, not a byte lerp)", () => {
    const [r, g, b] = parseRgb(mixOklab("#000000", "#ffffff", 0.5));
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(r).toBeLessThan(115);
    expect(r).toBeGreaterThan(0);
  });

  it("is monotonic in t along a single channel-ish axis (grey ramp)", () => {
    const samples = [0, 0.25, 0.5, 0.75, 1].map(
      (t) => parseRgb(mixOklab("#ffffff", "#000000", t))[0]
    );
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
    }
  });
});
