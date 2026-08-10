// Pure viewport-cull math shared by FamilyTreeViewerV6 and the offline
// audit-viewer-cull script. Standalone (no component imports) because the
// audit script runs under bare `tsx` with no jsdom/Next mocks.
//
// The pan transform is written at input rate, but the React card cull only
// re-runs on a trailing throttle during gestures (GESTURE_CULL_MS) — each
// cull tick re-renders the whole viewer, which is why the throttle exists.
// A fast drag can outrun a fixed overscan within one tick, so the newly
// exposed strip renders empty for a beat ("pop-in"). cullRect extends the
// rect's LEADING edge in the direction of motion, proportional to pan
// velocity, so cards mount just before they scroll into view. At v=0 it is
// exactly the old fixed-margin rect.

export const GESTURE_CULL_MS = 160;
export const CULL_BASE_MARGIN_PX = 200;
// The lookahead strip must survive to the NEXT cull tick, and a
// trailing-average velocity sample lags a hand that's still accelerating —
// 2x the tick interval covers both.
export const CULL_LOOKAHEAD_MS = 2 * GESTURE_CULL_MS;
export const CULL_MAX_LOOKAHEAD_PX = 1200;

export interface CullRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
}

// Per-axis lookahead extension + mount-cap centre bias, in canvas units.
// `v` is screen px/ms of d(translate)/dt for this axis.
function axisExtension(v: number, s: number): {
  extendMin: number;
  extendMax: number;
  bias: number;
} {
  const lead = Math.min(Math.abs(v) * CULL_LOOKAHEAD_MS, CULL_MAX_LOOKAHEAD_PX) / s;
  return {
    // v>0 means translate is increasing (content moving toward +axis),
    // so new content enters on the MIN side; v<0 enters on the MAX side.
    extendMin: v > 0 ? lead : 0,
    extendMax: v < 0 ? lead : 0,
    // Half the lookahead, signed toward whichever side is being
    // extended — biases the mount-cap's centre-priority sort so overflow
    // sheds the trailing band instead of the pre-mounted leading strip.
    // Bounded by lead/2, itself already clamped by CULL_MAX_LOOKAHEAD_PX,
    // so this never exceeds CULL_MAX_LOOKAHEAD_PX/2 screen px.
    bias: v < 0 ? lead / 2 : v > 0 ? -lead / 2 : 0,
  };
}

// The visible region of the CANVAS coordinate space, plus a (possibly
// motion-biased) centre for the mount-cap's nearest-first sort.
//
// vpW/vpH: viewport size in screen px. s/tx/ty: current transform (tx/ty in
// screen px, per writeTransform). vx/vy: screen px/ms of d(tx)/dt, d(ty)/dt
// — omit for the settled/idle case, where the rect is exactly the old
// fixed-margin one.
//
// rect(v) is always a strict superset of rect(0): the lookahead only ever
// ADDS to one edge per axis, so cullKeyOf's 100-screen-px cell-skip
// invariant (comfortably inside the 200px BASE margin) still holds no
// matter the velocity.
export function cullRect(
  vpW: number,
  vpH: number,
  s: number,
  tx: number,
  ty: number,
  vx = 0,
  vy = 0
): CullRect {
  if (!(s > 0)) {
    // Before the first measurement everything is a candidate, and the
    // "centre" is meaningless — return the origin so the cap's sort is
    // at least deterministic.
    return {
      minX: -Infinity,
      maxX: Infinity,
      minY: -Infinity,
      maxY: Infinity,
      centerX: 0,
      centerY: 0,
    };
  }
  // Margin in *screen px* so it doesn't collapse to nothing at low zoom
  // (200 / 0.1 = 2000 canvas px keeps the overscan generous enough to hide
  // cull pops during fast pans).
  const margin = CULL_BASE_MARGIN_PX / s;
  const ax = axisExtension(vx, s);
  const ay = axisExtension(vy, s);
  return {
    minX: -tx / s - margin - ax.extendMin,
    maxX: (vpW - tx) / s + margin + ax.extendMax,
    minY: -ty / s - margin - ay.extendMin,
    maxY: (vpH - ty) / s + margin + ay.extendMax,
    centerX: (vpW / 2 - tx) / s + ax.bias,
    centerY: (vpH / 2 - ty) / s + ay.bias,
  };
}
