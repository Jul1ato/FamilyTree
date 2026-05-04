import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { WidthCalculator } from "./widths";

// Phase 4 — Ancestor placement (ahnentafel walk up from focal).
//
// Anchor focal at (0, focalGen × ROW_H). Then recursively place
// ancestors above:
//   • One parent: same x as the descendant (column).
//   • Two parents: spread apart based on their respective subtree
//     widths so neither's column collides with the other's, then
//     centered over the descendant's card center.
//
// The output is a Map<id, {x, y}> of card top-left coords. y values
// come from the gen map (computed by Phase 2 layering, also reused
// from V2). Cycle protection via a `placed` set; a back-edge in
// adversarial data does not re-enter.

const HALF_CARD = SLOT.SLOT_W / 2;

export function placeAncestors(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  widths: WidthCalculator,
  focalId: string
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  if (!allowed.has(focalId)) return positions;

  const focalY = roundPx((gen.get(focalId) ?? 0) * SLOT.ROW_H);
  positions.set(focalId, { x: 0, y: focalY });
  walkUp(focalId, 0);

  function walkUp(personId: string, personCardLeft: number): void {
    const parents = (indexes.parentsOf.get(personId) ?? []).filter((p) =>
      allowed.has(p)
    );
    if (parents.length === 0) return;

    const personCenter = personCardLeft + HALF_CARD;

    if (parents.length === 1) {
      const onlyParent = parents[0];
      if (positions.has(onlyParent)) return; // cycle guard
      const parentCardLeft = roundPx(personCardLeft);
      const parentY = roundPx((gen.get(onlyParent) ?? 0) * SLOT.ROW_H);
      positions.set(onlyParent, { x: parentCardLeft, y: parentY });
      walkUp(onlyParent, parentCardLeft);
      return;
    }

    // ≥ 2 parents — process the first two as the couple.
    const [p1, p2] = parents;
    if (positions.has(p1) || positions.has(p2)) return; // cycle guard

    const wLeft = widths.ancestorTreeWidth(p1);
    const wRight = widths.ancestorTreeWidth(p2);

    const distForCouple = SLOT.SLOT_W + SLOT.COUPLE_GAP;
    const distForSubtrees = (wLeft + wRight) / 2;
    const distance = Math.max(distForCouple, distForSubtrees);

    const leftCenter = personCenter - distance / 2;
    const rightCenter = personCenter + distance / 2;

    const leftCardLeft = roundPx(leftCenter - HALF_CARD);
    const rightCardLeft = roundPx(rightCenter - HALF_CARD);

    const p1Y = roundPx((gen.get(p1) ?? 0) * SLOT.ROW_H);
    const p2Y = roundPx((gen.get(p2) ?? 0) * SLOT.ROW_H);
    positions.set(p1, { x: leftCardLeft, y: p1Y });
    positions.set(p2, { x: rightCardLeft, y: p2Y });

    walkUp(p1, leftCardLeft);
    walkUp(p2, rightCardLeft);
  }

  return positions;
}
