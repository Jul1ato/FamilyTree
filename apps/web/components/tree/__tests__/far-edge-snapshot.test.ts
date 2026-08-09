// Unit tests for FarZoomCanvas's edge-snapshot staleness check. Pure
// function, no 2D context involved (jsdom has none) — it just decides
// whether draw() needs to re-stroke the offscreen connector bitmap
// before blitting it, or whether the cached one still covers the frame
// about to be drawn.
import { describe, it, expect } from "vitest";
import {
  edgeSnapshotStale,
  type EdgeSnapshotCache,
} from "@/components/tree/FarZoomCanvas";

// A snapshot captured with s=1, tx=0, ty=0 against a 1000×800 backing
// store (dpr 2) and a 25% margin — 250×200 device px of extra bitmap
// split evenly on every side.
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

describe("edgeSnapshotStale", () => {
  it("is stale with no cache yet", () => {
    expect(edgeSnapshotStale(null, { s: 1, tx: 0, ty: 0 }, SIZE, 1000)).toBe(
      true
    );
  });

  it("is not stale immediately after capture (same view, same size)", () => {
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1, tx: 0, ty: 0 }, SIZE, 1000)
    ).toBe(false);
  });

  it("goes stale once the cull cadence window has elapsed", () => {
    // EDGE_SNAPSHOT_MS is 160; same view, just older.
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1, tx: 0, ty: 0 }, SIZE, 1161)
    ).toBe(true);
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1, tx: 0, ty: 0 }, SIZE, 1159)
    ).toBe(false);
  });

  it("stays fresh for a small pan that the margin still covers", () => {
    // Comfortably inside the ±62.5/±50 px window the margin buys at
    // this size/dpr (see the derivation in the plan/test comments).
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1, tx: 30, ty: 20 }, SIZE, 1050)
    ).toBe(false);
  });

  it("goes stale once a fast pan exits the margin's coverage", () => {
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1, tx: 100, ty: 0 }, SIZE, 1010)
    ).toBe(true);
  });

  it("stays fresh across a small zoom-in that the margin still covers", () => {
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 1.05, tx: 0, ty: 0 }, SIZE, 1010)
    ).toBe(false);
  });

  it("goes stale on a zoom-out large enough to exceed the snapshot's extent", () => {
    // Zooming out means each snapshot pixel covers less canvas area
    // than needed, so the current viewport maps back into more
    // offscreen pixels than the margin actually stroked.
    expect(
      edgeSnapshotStale(BASE_CACHE, { s: 0.5, tx: 0, ty: 0 }, SIZE, 1010)
    ).toBe(true);
  });

  it("goes stale immediately when the backing-store size changes", () => {
    expect(
      edgeSnapshotStale(
        BASE_CACHE,
        { s: 1, tx: 0, ty: 0 },
        { w: 1200, h: 800, dpr: 2 },
        1000
      )
    ).toBe(true);
    expect(
      edgeSnapshotStale(
        BASE_CACHE,
        { s: 1, tx: 0, ty: 0 },
        { w: 1000, h: 800, dpr: 3 },
        1000
      )
    ).toBe(true);
  });
});
