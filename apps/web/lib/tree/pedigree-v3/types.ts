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

// Card / slot dimensions. ROW_H = 330 derives from V6 spec Section 1.1:
// 260 px gen-gap = 60 (top reserve) + 128 (32×4 lane band) + 60
// (bottom reserve) + 12 slack. ROW_H = CARD_H + gen-gap = 70 + 260.
export const SLOT = {
  CARD_W: 210,
  CARD_H: 70,
  SLOT_W: 240,
  ROW_H: 330,
  COUPLE_GAP: 30,
  SIB_GAP: 30,
  GROUP_GAP: 70,
} as const;

// V6 lane-staggering constants (Section 1.2). The bus for a family group
// sits 60 px below parentBottom + lane * LANE_STEP px, where lane is
// derived from a deterministic hash of the parents-key. 32 lanes × 4 px =
// 128 px band; ROW_H above reserves 140 px for it (12 px slack).
//
// LONG_BUS_THRESHOLD (Section 1.3): if a family's bus would span more than
// 360 px, edge routing falls back to per-child asymmetric Bezier curves
// instead of a single horizontal bus. This avoids visual confusion on
// wide-spread sibling rows. Lands in Step 3.
export const LANE_COUNT = 32;
export const LANE_STEP = 4;
export const BAND_HEIGHT = LANE_COUNT * LANE_STEP; // 128
export const LANE_BASE_OFFSET = 60; // px below parentBottom where lane 0 sits
export const LONG_BUS_THRESHOLD = SLOT.SLOT_W * 1.5; // 360
