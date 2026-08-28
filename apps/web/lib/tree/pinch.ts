// Two-finger pinch math for the tree viewport. Pure functions, no DOM —
// same contract as viewport-cull.ts: the viewer owns the event plumbing
// and multi-pointer bookkeeping, this module owns the geometry, and the
// tests below pin the geometry down.
//
// Coordinate space: everything is viewport-local pixels (client coords
// minus the viewport's bounding rect), because that is the space tx/ty
// live in. A world point w maps to screen at `w * scale + t`.

export interface PinchPoint {
  x: number;
  y: number;
}

export interface PinchTransform {
  scale: number;
  tx: number;
  ty: number;
}

// Below this finger separation the distance ratio is numerically
// meaningless (and division approaches a pole) — treat the frame as
// no-op rather than letting one jittery sample fling the scale.
const MIN_FINGER_DIST = 1e-3;

/**
 * Advance the viewport transform by one two-finger frame.
 *
 * The gesture decomposes into two independent parts:
 * 1. zoom by the finger-distance ratio, anchored at the PREVIOUS
 *    centroid (same algebra as the wheel path's zoomAt), and
 * 2. translate by the centroid delta, so two fingers moving in parallel
 *    pan without zooming.
 *
 * The scale is hard-clamped to [minScale, maxScale] — no rubber-band:
 * unlike the wheel path there is no idle timer to spring it back, and a
 * pinch that ends past the wall would just stay there.
 */
export function applyPinch(
  t: PinchTransform,
  prevA: PinchPoint,
  prevB: PinchPoint,
  curA: PinchPoint,
  curB: PinchPoint,
  minScale: number,
  maxScale: number
): PinchTransform {
  const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const curDist = Math.hypot(curB.x - curA.x, curB.y - curA.y);
  if (prevDist < MIN_FINGER_DIST || curDist < MIN_FINGER_DIST) return t;

  const nextScale = Math.max(
    minScale,
    Math.min(maxScale, t.scale * (curDist / prevDist))
  );
  // Derive the applied factor from the clamped scale so the anchor math
  // stays exact at the walls — zooming with the raw ratio and then
  // clamping would drift the anchor point every frame spent pinned.
  const factor = nextScale / t.scale;

  const prevCx = (prevA.x + prevB.x) / 2;
  const prevCy = (prevA.y + prevB.y) / 2;
  const curCx = (curA.x + curB.x) / 2;
  const curCy = (curA.y + curB.y) / 2;

  return {
    scale: nextScale,
    tx: prevCx - (prevCx - t.tx) * factor + (curCx - prevCx),
    ty: prevCy - (prevCy - t.ty) * factor + (curCy - prevCy),
  };
}
