// Pure math coverage for the velocity-aware viewport cull rect — see
// apps/web/lib/tree/viewport-cull.ts for the mechanism this backs (fast
// pans outrunning the fixed-margin cull, leaving a newly exposed strip
// empty until the next cull tick). No DOM, no component mount: this is
// the same module the offline audit-viewer-cull script imports, so it
// has to stay a plain node-environment test.

import { describe, it, expect } from "vitest";
import {
  cullRect,
  runwayPx,
  emergencyThresholdPx,
  shouldEmergencyCull,
  CULL_BASE_MARGIN_PX,
  CULL_LOOKAHEAD_MS,
  CULL_MAX_LOOKAHEAD_PX,
  GESTURE_CULL_MS,
  EMERGENCY_COMMIT_BUDGET_MS,
  EMERGENCY_MIN_RUNWAY_PX,
  EMERGENCY_MIN_INTERVAL_MS,
  EMERGENCY_MIN_SAMPLE_MS,
} from "@/lib/tree/viewport-cull";

const VP_W = 1600;
const VP_H = 900;

// Hand-computed base (v=0) rect — the pre-existing fixed-margin formula,
// reproduced independently so the test doesn't just restate cullRect's
// own implementation.
function baseRect(s: number, tx: number, ty: number) {
  const margin = CULL_BASE_MARGIN_PX / s;
  return {
    minX: -tx / s - margin,
    maxX: (VP_W - tx) / s + margin,
    minY: -ty / s - margin,
    maxY: (VP_H - ty) / s + margin,
    centerX: (VP_W / 2 - tx) / s,
    centerY: (VP_H / 2 - ty) / s,
  };
}

describe("cullRect", () => {
  it("constants: lookahead is 2x the cull tick interval", () => {
    expect(GESTURE_CULL_MS).toBe(160);
    expect(CULL_LOOKAHEAD_MS).toBe(2 * GESTURE_CULL_MS);
  });

  it("at v=0, matches the old fixed-margin rect exactly", () => {
    const s = 0.5;
    const tx = 123;
    const ty = -45;
    const r = cullRect(VP_W, VP_H, s, tx, ty, 0, 0);
    expect(r).toEqual(baseRect(s, tx, ty));
  });

  it("omitting velocity defaults to the same v=0 rect", () => {
    const s = 0.7;
    const tx = 10;
    const ty = 20;
    const withZeros = cullRect(VP_W, VP_H, s, tx, ty, 0, 0);
    const omitted = cullRect(VP_W, VP_H, s, tx, ty);
    expect(omitted).toEqual(withZeros);
  });

  it("before the first measurement (s<=0), falls back to +/-Infinity", () => {
    const r = cullRect(VP_W, VP_H, 0, 100, 100, 5, 5);
    expect(r).toEqual({
      minX: -Infinity,
      maxX: Infinity,
      minY: -Infinity,
      maxY: Infinity,
      centerX: 0,
      centerY: 0,
    });
  });

  describe("directional extension: dragging content increases tx (vx>0) extends the MIN side, decreasing tx (vx<0) extends the MAX side; y is symmetric", () => {
    const s = 0.5;
    const tx = 50;
    const ty = -20;
    const base = baseRect(s, tx, ty);

    it("vx>0 extends minX only", () => {
      const vx = 2;
      const lead = Math.min(Math.abs(vx) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, 0);
      expect(r.minX).toBeCloseTo(base.minX - lead);
      expect(r.maxX).toBeCloseTo(base.maxX);
      expect(r.minY).toBeCloseTo(base.minY);
      expect(r.maxY).toBeCloseTo(base.maxY);
    });

    it("vx<0 extends maxX only", () => {
      const vx = -2;
      const lead = Math.min(Math.abs(vx) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, 0);
      expect(r.maxX).toBeCloseTo(base.maxX + lead);
      expect(r.minX).toBeCloseTo(base.minX);
      expect(r.minY).toBeCloseTo(base.minY);
      expect(r.maxY).toBeCloseTo(base.maxY);
    });

    it("vy>0 extends minY only", () => {
      const vy = 3;
      const lead = Math.min(Math.abs(vy) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, 0, vy);
      expect(r.minY).toBeCloseTo(base.minY - lead);
      expect(r.maxY).toBeCloseTo(base.maxY);
      expect(r.minX).toBeCloseTo(base.minX);
      expect(r.maxX).toBeCloseTo(base.maxX);
    });

    it("vy<0 extends maxY only", () => {
      const vy = -3;
      const lead = Math.min(Math.abs(vy) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, 0, vy);
      expect(r.maxY).toBeCloseTo(base.maxY + lead);
      expect(r.minY).toBeCloseTo(base.minY);
      expect(r.minX).toBeCloseTo(base.minX);
      expect(r.maxX).toBeCloseTo(base.maxX);
    });

    it("x and y extensions are independent (diagonal motion)", () => {
      const vx = -4;
      const vy = 2;
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, vy);
      const leadX = Math.min(Math.abs(vx) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const leadY = Math.min(Math.abs(vy) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      expect(r.maxX).toBeCloseTo(base.maxX + leadX);
      expect(r.minX).toBeCloseTo(base.minX);
      expect(r.minY).toBeCloseTo(base.minY - leadY);
      expect(r.maxY).toBeCloseTo(base.maxY);
    });
  });

  it("clamps the lookahead at CULL_MAX_LOOKAHEAD_PX regardless of how fast the velocity is", () => {
    const s = 0.4;
    const base = baseRect(s, 0, 0);
    const moderate = cullRect(VP_W, VP_H, s, 0, 0, -10, 0); // 10*320=3200 > clamp
    const extreme = cullRect(VP_W, VP_H, s, 0, 0, -1000, 0); // way over
    const clampedLead = CULL_MAX_LOOKAHEAD_PX / s;
    expect(moderate.maxX).toBeCloseTo(base.maxX + clampedLead);
    expect(extreme.maxX).toBeCloseTo(base.maxX + clampedLead);
    expect(moderate.maxX).toBeCloseTo(extreme.maxX);
  });

  it("scale law: the same screen velocity produces double the canvas-space extension at half the scale", () => {
    const vx = 1; // stays well under the clamp at both scales below
    const s1 = 0.5;
    const s2 = 0.25;
    const base1 = baseRect(s1, 0, 0);
    const base2 = baseRect(s2, 0, 0);
    const ext1 = cullRect(VP_W, VP_H, s1, 0, 0, vx, 0).minX - base1.minX;
    const ext2 = cullRect(VP_W, VP_H, s2, 0, 0, vx, 0).minX - base2.minX;
    expect(ext2).toBeCloseTo(2 * ext1);
  });

  it("rect(v) is always a strict superset of rect(0) over a grid of velocities", () => {
    const s = 0.6;
    const tx = 30;
    const ty = -15;
    const base = baseRect(s, tx, ty);
    const velocities = [
      [0, 0],
      [3, 0],
      [-3, 0],
      [0, 3],
      [0, -3],
      [5, -5],
      [-5, 5],
      [50, 50],
      [-500, -500],
    ];
    for (const [vx, vy] of velocities) {
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, vy);
      expect(r.minX).toBeLessThanOrEqual(base.minX + 1e-9);
      expect(r.maxX).toBeGreaterThanOrEqual(base.maxX - 1e-9);
      expect(r.minY).toBeLessThanOrEqual(base.minY + 1e-9);
      expect(r.maxY).toBeGreaterThanOrEqual(base.maxY - 1e-9);
    }
  });

  describe("mount-cap centre bias", () => {
    const s = 0.5;
    const tx = 0;
    const ty = 0;
    const base = baseRect(s, tx, ty);

    it("is unbiased at v=0", () => {
      const r = cullRect(VP_W, VP_H, s, tx, ty, 0, 0);
      expect(r.centerX).toBeCloseTo(base.centerX);
      expect(r.centerY).toBeCloseTo(base.centerY);
    });

    it("biases centerX toward the MAX side when vx<0 (same side the extension grows)", () => {
      const vx = -2;
      const lead = Math.min(Math.abs(vx) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, 0);
      expect(r.centerX).toBeCloseTo(base.centerX + lead / 2);
    });

    it("biases centerX toward the MIN side when vx>0", () => {
      const vx = 2;
      const lead = Math.min(Math.abs(vx) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, vx, 0);
      expect(r.centerX).toBeCloseTo(base.centerX - lead / 2);
    });

    it("biases centerY symmetrically", () => {
      const vy = -2;
      const lead = Math.min(Math.abs(vy) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
      const r = cullRect(VP_W, VP_H, s, tx, ty, 0, vy);
      expect(r.centerY).toBeCloseTo(base.centerY + lead / 2);
    });

    it("never exceeds CULL_MAX_LOOKAHEAD_PX/2 (screen px, converted to canvas units) even at extreme velocity", () => {
      const r = cullRect(VP_W, VP_H, s, tx, ty, -1000, 0);
      const maxBiasCanvasUnits = CULL_MAX_LOOKAHEAD_PX / 2 / s;
      expect(r.centerX - base.centerX).toBeCloseTo(maxBiasCanvasUnits);
      expect(r.centerX - base.centerX).toBeLessThanOrEqual(maxBiasCanvasUnits + 1e-9);
    });
  });
});

// Emergency cull: a pure "runway" check that lets the viewer pull a cull
// tick forward, at input rate, instead of waiting for the next
// GESTURE_CULL_MS tick — closes the two timing holes plain lookahead can't
// (velocity==0 at gesture start, and lookahead saturating on very fast
// drags). See apps/web/lib/tree/viewport-cull.ts's module doc comment.
describe("runwayPx", () => {
  it("is exactly CULL_BASE_MARGIN_PX for a fresh v=0 cull, at multiple scales", () => {
    for (const s of [0.1, 0.5, 1, 2]) {
      const tx = 37;
      const ty = -19;
      const rect = cullRect(VP_W, VP_H, s, tx, ty, 0, 0);
      expect(runwayPx(rect, VP_W, VP_H, s, tx, ty)).toBeCloseTo(CULL_BASE_MARGIN_PX);
    }
  });

  it("shrinks by exactly the pan distance as the viewport moves past the stamp", () => {
    const s = 1;
    const rect = cullRect(VP_W, VP_H, s, 0, 0, 0, 0);
    // Pan 50 screen px to the right (tx decreases as content moves left
    // under the finger, exposing new content on the right/maxX side).
    const runway = runwayPx(rect, VP_W, VP_H, s, -50, 0);
    // maxX side consumed by 50px -> runway drops to 200-50=150; minX side
    // gains 50px -> runway there is 250. Min of the four is 150.
    expect(runway).toBeCloseTo(CULL_BASE_MARGIN_PX - 50);
  });

  it("goes negative once the viewport has outrun the culled rect (a hole is visible now)", () => {
    const s = 1;
    const rect = cullRect(VP_W, VP_H, s, 0, 0, 0, 0);
    const runway = runwayPx(rect, VP_W, VP_H, s, -250, 0);
    expect(runway).toBeCloseTo(CULL_BASE_MARGIN_PX - 250);
    expect(runway).toBeLessThan(0);
  });

  it("velocity-extended stamp: min-of-four picks the un-extended perpendicular edge (pan-dominant motion)", () => {
    const s = 1;
    const vx = 2; // extends minX by lead = min(2*320,1200) = 640
    const rect = cullRect(VP_W, VP_H, s, 0, 0, vx, 0);
    // No further motion since the stamp: minX runway = 200+640=840,
    // maxX runway = 200, minY/maxY runway = 200. Min = 200 (unextended axis).
    expect(runwayPx(rect, VP_W, VP_H, s, 0, 0)).toBeCloseTo(CULL_BASE_MARGIN_PX);
  });

  it("diagonal motion: min-of-four reflects whichever axis is closest to breach", () => {
    const s = 1;
    const rect = cullRect(VP_W, VP_H, s, 0, 0, 0, 0);
    // Panned 30px right and 120px down since the stamp.
    const runway = runwayPx(rect, VP_W, VP_H, s, -30, -120);
    expect(runway).toBeCloseTo(CULL_BASE_MARGIN_PX - 120);
  });

  it("zoom-out shrinks all four edges' runway at once", () => {
    const rect = cullRect(VP_W, VP_H, 1, 0, 0, 0, 0);
    const runwayAtSameScale = runwayPx(rect, VP_W, VP_H, 1, 0, 0);
    const runwayAfterZoomOut = runwayPx(rect, VP_W, VP_H, 0.5, 0, 0);
    expect(runwayAfterZoomOut).toBeLessThan(runwayAtSameScale);
  });

  it("s<=0 falls back to Infinity", () => {
    const rect = cullRect(VP_W, VP_H, 1, 0, 0, 0, 0);
    expect(runwayPx(rect, VP_W, VP_H, 0, 0, 0)).toBe(Infinity);
  });
});

describe("emergencyThresholdPx", () => {
  it("is floored at EMERGENCY_MIN_RUNWAY_PX for slow/zero speed", () => {
    expect(emergencyThresholdPx(0)).toBe(EMERGENCY_MIN_RUNWAY_PX);
    expect(emergencyThresholdPx(0.1)).toBe(EMERGENCY_MIN_RUNWAY_PX);
  });

  it("is linear in speed above the floor", () => {
    const speed = 5; // 5 px/ms * 50ms budget = 250 > floor
    expect(emergencyThresholdPx(speed)).toBeCloseTo(speed * EMERGENCY_COMMIT_BUDGET_MS);
  });
});

describe("shouldEmergencyCull", () => {
  const base = {
    runwayPx: 50,
    speedPxPerMs: 3,
    sampleDtMs: 100,
    msSinceLastEmergency: 200,
  };

  it("fires when runway has dropped below the speed-scaled threshold", () => {
    // threshold = max(100, 3*50) = 150; runway=50 < 150
    expect(shouldEmergencyCull(base)).toBe(true);
  });

  it("does not fire when runway is comfortably above threshold", () => {
    expect(shouldEmergencyCull({ ...base, runwayPx: 500 })).toBe(false);
  });

  it("is blocked by the min-sample-age guard independently", () => {
    expect(
      shouldEmergencyCull({ ...base, sampleDtMs: EMERGENCY_MIN_SAMPLE_MS - 1 })
    ).toBe(false);
  });

  it("is blocked by the min-interval-since-last-emergency guard independently", () => {
    expect(
      shouldEmergencyCull({
        ...base,
        msSinceLastEmergency: EMERGENCY_MIN_INTERVAL_MS - 1,
      })
    ).toBe(false);
  });

  it("boundary: strictly less-than, not less-than-or-equal", () => {
    // threshold = max(100, 3*50) = 150; runway exactly at threshold does not fire
    expect(shouldEmergencyCull({ ...base, runwayPx: 150 })).toBe(false);
    expect(shouldEmergencyCull({ ...base, runwayPx: 149.999 })).toBe(true);
  });

  it("hole-1 timing scenario: a 3px/ms drag starting from rest triggers well before the fixed 200px margin breaches", () => {
    // v=3px/ms, from a fresh v=0 cull (runway=200 at t=0). Margin alone is
    // consumed at t = 200/3 ~= 66.7ms. The emergency check first becomes
    // eligible once EMERGENCY_MIN_SAMPLE_MS has elapsed (24ms), at which
    // point runway = 200 - 3*24 = 128, and threshold = max(100,3*50)=150 —
    // so it fires immediately at t=24ms, well ahead of the t~=66.7ms breach.
    const speed = 3;
    const tMs = EMERGENCY_MIN_SAMPLE_MS;
    const runwayAtT = CULL_BASE_MARGIN_PX - speed * tMs;
    expect(
      shouldEmergencyCull({
        runwayPx: runwayAtT,
        speedPxPerMs: speed,
        sampleDtMs: tMs,
        msSinceLastEmergency: Infinity,
      })
    ).toBe(true);
    expect(tMs).toBeLessThan(CULL_BASE_MARGIN_PX / speed);
  });

  it("constants sanity: emergency interval is faster than the gesture cull tick, and the runway floor is below the base margin", () => {
    expect(EMERGENCY_MIN_INTERVAL_MS).toBeLessThan(GESTURE_CULL_MS);
    expect(EMERGENCY_MIN_RUNWAY_PX).toBeLessThan(CULL_BASE_MARGIN_PX);
  });
});
