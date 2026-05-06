// Pedigree V3 — focal-anchored layout. The previous V2 attempted a
// top-down recursion from root ancestors; that failed on convergence
// (multiple lineages descending to the focal person). V3 anchors at
// the focal person and grows outward.

// LineageRole: every person in the layout's `allowed` set is
// classified relative to the focal person. The classifier (Phase 1)
// produces a Map<id, LineageRole>; the placement phases consume it.

export type Side = "left" | "right";
// "left" / "right" mirror "paternal" / "maternal" but are labeled
// neutrally because the data may not specify which parent is which.
// Convention: the first parent in parentsOf[focal] is "left",
// second is "right". Side propagates upward via descendant.

export type LineageRole =
  | { kind: "focal" }
  | { kind: "ancestor"; depth: number; side: Side }
  | { kind: "descendant"; depth: number }
  | {
      // A sibling of an ancestor of the focal — uncle/aunt at depth N.
      // `via` is the ancestor whose sibling this is (i.e. the
      // common parent's child that is on the focal's main line).
      kind: "ancestor-sibling";
      depth: number;
      side: Side;
      via: string;
    }
  | {
      // A descendant of an ancestor-sibling — cousins of various
      // degrees. `via` is the ancestor-sibling root they descend from.
      kind: "cousin";
      depth: number;       // gen distance from focal (positive = below focal's gen)
      side: Side;
      via: string;
    }
  | {
      // Married-in: spouse of someone classified above (focal,
      // ancestor, descendant, ancestor-sibling, cousin).
      kind: "spouse";
      of: string;
    };

export interface FocalGraph {
  focalId: string;
  // Every person in the allowed set, classified.
  roles: Map<string, LineageRole>;
}

// Round to integer pixel for crisp rendering at any zoom level. Float
// coordinates produce sub-pixel anti-aliasing that looks like gaps when
// the user zooms in. Every position write should pass through this.
export const roundPx = (v: number): number => Math.round(v);

// Card / slot dimensions. Aligned with the framework wrapper at
// apps/web/lib/tree/layout.ts (SLOT_W=260, SLOT_H=120) so V6 produces
// visually-equivalent layouts to the production tree, just uncapped.
//
// ROW_H = 200 (framework's 120 + 80 px) gives us room for an 8-lane
// stagger band (32 px) without bus stripes piling up at scale. Reverting
// to ROW_H=120 would lose lane-staggering and reintroduce the S7/S8
// stripe bug at high card counts; +80 px is a small visual concession.
//
// Couple/sib/group gaps are zero — every card is at SLOT_W stride, the
// same uniform spacing the framework uses (couples are just adjacent
// slots, no special gap).
export const SLOT = {
  CARD_W: 210,
  CARD_H: 70,
  SLOT_W: 260,
  ROW_H: 200,
  COUPLE_GAP: 0,
  SIB_GAP: 0,
  GROUP_GAP: 0,
} as const;

// V6 lane-staggering constants. LANE_STEP=8 gives visibly distinguishable
// y separation between bumped buses even at fit-to-screen zoom. 12 lanes
// × 8 px = 96 px band, + 20 px top reserve + 14 px bottom reserve = 130
// ≤ ROW_H - CARD_H = 130 ✓. Below 12 lanes, claimLane saturates faster on
// dense Julian-style trees.
//
// LONG_BUS_THRESHOLD = Infinity disables the per-child Bezier fallback —
// the framework only emits straight trunk-and-bus, so V6 should too.
export const LANE_COUNT = 12;
export const LANE_STEP = 8;
export const BAND_HEIGHT = LANE_COUNT * LANE_STEP; // 96
export const LANE_BASE_OFFSET = 20; // px below parentBottom where lane 0 sits
export const LONG_BUS_THRESHOLD = Number.POSITIVE_INFINITY;
