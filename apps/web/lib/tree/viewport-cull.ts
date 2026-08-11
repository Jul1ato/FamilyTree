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
//
// GESTURE_CULL_MS is no longer the only cadence: it's the CEILING. The
// emergency-cull functions below (runwayPx/shouldEmergencyCull) let the
// viewer pull a cull tick forward, at input rate, whenever the leading
// margin is about to be consumed before the next scheduled tick would fire
// — this is what makes cadence adapt from ~6Hz idle up to a rate-limited
// ceiling during violent flicks, closing the two timing holes plain
// lookahead can't (velocity==0 at gesture start, and lookahead saturating
// at CULL_MAX_LOOKAHEAD_PX on very fast drags).

export const GESTURE_CULL_MS = 160;
export const CULL_BASE_MARGIN_PX = 200;
// The lookahead strip must survive to the NEXT cull tick, and a
// trailing-average velocity sample lags a hand that's still accelerating —
// 2x the tick interval covers both.
export const CULL_LOOKAHEAD_MS = 2 * GESTURE_CULL_MS;
export const CULL_MAX_LOOKAHEAD_PX = 1200;

// Emergency cull: fired outside the normal GESTURE_CULL_MS cadence when the
// runway (screen-px distance from the viewport edge to the last-culled
// rect's edge) is about to run out before the next tick could refresh it.
//
// EMERGENCY_COMMIT_BUDGET_MS: fire while there's still roughly one React
// commit's worth of runway left, not right at the wire.
// EMERGENCY_MIN_RUNWAY_PX: static floor for the v~0 case (e.g. a fast
// zoom-out, where speedPxPerMs computed from tx/ty deltas alone can be
// small even though all four edges are shrinking).
// EMERGENCY_MIN_INTERVAL_MS: rate-limits emergency renders to ~12.5Hz so a
// sustained flick can't re-render the whole viewer on every input event.
// EMERGENCY_MIN_SAMPLE_MS: ignores the first jittery sample(s) right after
// pointerdown, before velocity has settled into something measurable.
//
// Steady state (documented, not just asserted in tests): a fresh v=0 cull
// has runway exactly CULL_BASE_MARGIN_PX (200 screen px), scale-invariant.
// Below ~3.75 px/ms (200/EMERGENCY_COMMIT_BUDGET_MS... see below) the
// regular 160ms cadence never lets runway approach the threshold, so
// emergencies only fire once, right at gesture start, closing the
// velocity-resets-to-0 hole. Above that speed the threshold exceeds even
// the constant 200px on the perpendicular edges, so shouldEmergencyCull
// fires every EMERGENCY_MIN_INTERVAL_MS window — that IS the intended
// commit-rate ceiling for violent flicks, not a bug.
export const EMERGENCY_COMMIT_BUDGET_MS = 50;
export const EMERGENCY_MIN_RUNWAY_PX = 100;
export const EMERGENCY_MIN_INTERVAL_MS = 80;
export const EMERGENCY_MIN_SAMPLE_MS = 24;

export interface CullRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
}

// Snapshot of the params a cull rect was last computed from — enough to
// rebuild the same CullRect later (for a runway check) without re-deriving
// it from component state.
export interface CulledViewStamp {
  vpW: number;
  vpH: number;
  s: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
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

// Screen-px distance from the CURRENT viewport's un-margined edges to a
// (fixed, already-computed) cull rect's edges, minimum over all four sides.
// `rect` is normally the last-committed cull rect (built from a stamp
// that's now slightly stale); vpW/vpH/s/tx/ty are the CURRENT transform,
// sampled at input rate. As the user keeps panning/zooming after that last
// commit, this shrinks toward zero and then goes negative once the
// viewport has outrun what was culled — a hole is on screen right now.
//
// Min-over-four (not just the leading edge) is deliberate: it also catches
// fast zoom-out, where every edge's runway shrinks at once, not just the
// one in the direction of a translate.
export function runwayPx(
  rect: CullRect,
  vpW: number,
  vpH: number,
  s: number,
  tx: number,
  ty: number
): number {
  if (!(s > 0)) return Infinity;
  const minXVp = -tx / s;
  const maxXVp = (vpW - tx) / s;
  const minYVp = -ty / s;
  const maxYVp = (vpH - ty) / s;
  const runwayMinX = (minXVp - rect.minX) * s;
  const runwayMaxX = (rect.maxX - maxXVp) * s;
  const runwayMinY = (minYVp - rect.minY) * s;
  const runwayMaxY = (rect.maxY - maxYVp) * s;
  return Math.min(runwayMinX, runwayMaxX, runwayMinY, runwayMaxY);
}

// Runway threshold (screen px) below which a cull should fire immediately
// rather than waiting for the next scheduled tick — scaled so faster motion
// gets a earlier trigger (roughly one commit's worth of travel), floored so
// near-zero speed (e.g. mid zoom-out) still gets *some* safety margin.
export function emergencyThresholdPx(speedPxPerMs: number): number {
  return Math.max(
    EMERGENCY_MIN_RUNWAY_PX,
    speedPxPerMs * EMERGENCY_COMMIT_BUDGET_MS
  );
}

export interface ShouldEmergencyCullArgs {
  runwayPx: number;
  speedPxPerMs: number;
  sampleDtMs: number;
  msSinceLastEmergency: number;
}

// Whether an out-of-band cull should fire right now, at input rate, instead
// of waiting for the next GESTURE_CULL_MS tick. Guarded by two independent
// throttles (min sample age, min interval since the last emergency) so a
// sustained flick can't re-render the whole viewer on every pointer event.
export function shouldEmergencyCull({
  runwayPx,
  speedPxPerMs,
  sampleDtMs,
  msSinceLastEmergency,
}: ShouldEmergencyCullArgs): boolean {
  if (sampleDtMs < EMERGENCY_MIN_SAMPLE_MS) return false;
  if (msSinceLastEmergency < EMERGENCY_MIN_INTERVAL_MS) return false;
  return runwayPx < emergencyThresholdPx(speedPxPerMs);
}
