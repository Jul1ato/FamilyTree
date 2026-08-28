import { describe, expect, it } from "vitest";
import {
  applyPinch,
  type PinchPoint,
  type PinchTransform,
} from "@/lib/tree/pinch";

const T: PinchTransform = { scale: 1, tx: 40, ty: -25 };
const MIN = 0.05;
const MAX = 8;

function screenOf(world: PinchPoint, t: PinchTransform): PinchPoint {
  return { x: world.x * t.scale + t.tx, y: world.y * t.scale + t.ty };
}

describe("applyPinch", () => {
  it("two fingers moving in parallel translate without zooming", () => {
    const next = applyPinch(
      T,
      { x: 100, y: 200 },
      { x: 180, y: 260 },
      { x: 130, y: 190 },
      { x: 210, y: 250 },
      MIN,
      MAX
    );
    expect(next.scale).toBeCloseTo(T.scale, 10);
    expect(next.tx).toBeCloseTo(T.tx + 30, 10);
    expect(next.ty).toBeCloseTo(T.ty - 10, 10);
  });

  it("a symmetric spread keeps the world point under the centroid fixed", () => {
    const centroid = { x: 200, y: 150 };
    // World point currently rendered at the centroid.
    const world = {
      x: (centroid.x - T.tx) / T.scale,
      y: (centroid.y - T.ty) / T.scale,
    };
    const next = applyPinch(
      T,
      { x: 180, y: 150 },
      { x: 220, y: 150 },
      { x: 140, y: 150 },
      { x: 260, y: 150 },
      MIN,
      MAX
    );
    expect(next.scale).toBeCloseTo(3, 10); // 120px apart / 40px apart
    const after = screenOf(world, next);
    expect(after.x).toBeCloseTo(centroid.x, 8);
    expect(after.y).toBeCloseTo(centroid.y, 8);
  });

  it("composes spread and drift: anchor tracks the moving centroid", () => {
    const prevA = { x: 100, y: 100 };
    const prevB = { x: 140, y: 100 };
    const curA = { x: 130, y: 160 };
    const curB = { x: 210, y: 160 };
    const next = applyPinch(T, prevA, prevB, curA, curB, MIN, MAX);
    expect(next.scale).toBeCloseTo(2, 10);
    // The world point under the OLD centroid must land on the NEW one.
    const world = {
      x: (120 - T.tx) / T.scale,
      y: (100 - T.ty) / T.scale,
    };
    const after = screenOf(world, next);
    expect(after.x).toBeCloseTo(170, 8);
    expect(after.y).toBeCloseTo(160, 8);
  });

  it("clamps at maxScale and keeps the anchor exact at the wall", () => {
    const t = { scale: 6, tx: 0, ty: 0 };
    const next = applyPinch(
      t,
      { x: 90, y: 100 },
      { x: 110, y: 100 },
      { x: 50, y: 100 },
      { x: 150, y: 100 }, // ×5 spread would be scale 30
      MIN,
      MAX
    );
    expect(next.scale).toBe(MAX);
    // Anchor math must use the clamped factor (8/6), not the raw ×5.
    const world = { x: 100 / 6, y: 100 / 6 };
    const after = screenOf(world, next);
    expect(after.x).toBeCloseTo(100, 8);
    expect(after.y).toBeCloseTo(100, 8);
  });

  it("clamps at minScale", () => {
    const t = { scale: 0.06, tx: 0, ty: 0 };
    const next = applyPinch(
      t,
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 40, y: 0 },
      { x: 60, y: 0 },
      MIN,
      MAX
    );
    expect(next.scale).toBe(MIN);
  });

  it("returns the input unchanged for degenerate finger distances", () => {
    const same = { x: 50, y: 50 };
    expect(applyPinch(T, same, same, { x: 10, y: 10 }, { x: 90, y: 90 }, MIN, MAX)).toBe(T);
    expect(applyPinch(T, { x: 10, y: 10 }, { x: 90, y: 90 }, same, same, MIN, MAX)).toBe(T);
  });
});
