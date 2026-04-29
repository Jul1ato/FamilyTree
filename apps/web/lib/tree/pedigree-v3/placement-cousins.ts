import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { WidthCalculator } from "./widths";
import type { LineageRole } from "./types";

// Phase 6 — Place ancestor-siblings (uncles/aunts) and cousins.
//
// At this point Phases 4-5 have placed: the focal, every ancestor on
// both sides, and every direct descendant of the focal. What's still
// missing in `allowed`:
//   • ancestor-siblings: an ancestor's other children (focal's
//     uncles/aunts of various degrees)
//   • cousins: descendants of those ancestor-siblings
//   • spouses of any of the above
//
// Strategy:
//   For each ancestor A (sorted by depth, deepest first so widths
//   bubble up correctly), look at A's children. For each child that
//   is NOT already placed (i.e. not on the spine to focal), allocate
//   a slot adjacent to the spine-child (placed at the end of A's
//   children row) and run a `placeDescendants`-style walk inside it.
//
// To keep this simple and avoid colliding with already-placed nodes,
// we lay each uncle/aunt + their subtree out OUTSIDE the existing
// placement: to the LEFT or RIGHT of the spine-child depending on
// which side of the ancestor's couple-center they fall on.

const HALF_CARD = SLOT.SLOT_W / 2;

export function placeCousins(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  widths: WidthCalculator,
  positions: Map<string, { x: number; y: number }>,
  roles: Map<string, LineageRole>
): void {
  // Build list of ancestors with their depth + side, sort deepest first.
  // Side is needed to decide whether unplaced uncles go LEFT of the
  // placed spine-child or RIGHT of it (paternal vs maternal).
  const ancestors: Array<{ id: string; depth: number; side: "left" | "right" }> =
    [];
  for (const [id, role] of roles) {
    if (role.kind === "ancestor") {
      ancestors.push({ id, depth: role.depth, side: role.side });
    }
  }
  ancestors.sort((a, b) => b.depth - a.depth);

  for (const { id: ancId, side: ancSide } of ancestors) {
    const ancPos = positions.get(ancId);
    if (!ancPos) continue;
    const ancCenter = ancPos.x + HALF_CARD;

    const children = (indexes.childrenOf.get(ancId) ?? []).filter((c) =>
      allowed.has(c)
    );
    // Spine child: the one already placed (this is on the focal-bound chain)
    // and any unplaced ones are uncles/aunts to place.
    const placedChildren = children.filter((c) => positions.has(c));
    const unplacedChildren = children.filter((c) => !positions.has(c));
    if (unplacedChildren.length === 0) continue;

    // Compute widths for each unplaced uncle/aunt subtree.
    const unplacedWidths = unplacedChildren.map((c) =>
      widths.descendantTreeWidth(c)
    );

    // Find the existing children's bbox (where the spine-child lives).
    let placedLeft = Infinity;
    let placedRight = -Infinity;
    for (const c of placedChildren) {
      const cp = positions.get(c)!;
      const cw = widths.descendantTreeWidth(c);
      const cardLeft = cp.x;
      const subtreeLeft = cardLeft + HALF_CARD - cw / 2;
      const subtreeRight = cardLeft + HALF_CARD + cw / 2;
      if (subtreeLeft < placedLeft) placedLeft = subtreeLeft;
      if (subtreeRight > placedRight) placedRight = subtreeRight;
    }

    // Side determines whether unplaced uncles go LEFT or RIGHT of the
    // placed spine-child's subtree. Paternal-side ancestors push their
    // unplaced children further left; maternal further right.
    if (ancSide === "left") {
      let cursorLeft = placedLeft - SLOT.SIB_GAP;
      // Place from outermost (leftmost) to innermost so the closest
      // uncle/aunt is adjacent to the spine. We iterate the unplaced
      // list in reverse so the FIRST listed sibling lands closest to
      // the spine.
      for (let i = unplacedChildren.length - 1; i >= 0; i--) {
        const cid = unplacedChildren[i];
        const w = unplacedWidths[i];
        const subtreeRight = cursorLeft;
        const subtreeLeft = subtreeRight - w;
        const cardCenter = (subtreeLeft + subtreeRight) / 2;
        const cardLeft = cardCenter - HALF_CARD;
        const childY = (gen.get(cid) ?? 0) * SLOT.ROW_H;
        positions.set(cid, { x: cardLeft, y: childY });
        placeDescendantsOf(cid, cardLeft);
        cursorLeft = subtreeLeft - SLOT.SIB_GAP;
      }
    } else {
      let cursorRight = placedRight + SLOT.SIB_GAP;
      for (let i = 0; i < unplacedChildren.length; i++) {
        const cid = unplacedChildren[i];
        const w = unplacedWidths[i];
        const subtreeLeft = cursorRight;
        const subtreeRight = subtreeLeft + w;
        const cardCenter = (subtreeLeft + subtreeRight) / 2;
        const cardLeft = cardCenter - HALF_CARD;
        const childY = (gen.get(cid) ?? 0) * SLOT.ROW_H;
        positions.set(cid, { x: cardLeft, y: childY });
        placeDescendantsOf(cid, cardLeft);
        cursorRight = subtreeRight + SLOT.SIB_GAP;
      }
    }
    void ancCenter;
  }

  // Helper: place an uncle/aunt's descendant tree below them.
  function placeDescendantsOf(personId: string, anchorCardLeft: number): void {
    const personPos = positions.get(personId);
    if (!personPos) return;
    const personCenter = anchorCardLeft + HALF_CARD;

    // Place primary partner adjacent if not yet placed
    const partners = (indexes.partnersOf.get(personId) ?? []).filter((p) =>
      allowed.has(p)
    );
    let coupleCenter = personCenter;
    const partner = partners[0];
    if (partner !== undefined && !positions.has(partner)) {
      const partnerY = roundPx(
        (gen.get(partner) ?? gen.get(personId) ?? 0) * SLOT.ROW_H
      );
      const partnerCardLeft = roundPx(anchorCardLeft + SLOT.SLOT_W + SLOT.COUPLE_GAP);
      positions.set(partner, { x: partnerCardLeft, y: partnerY });
      coupleCenter = (personCenter + partnerCardLeft + HALF_CARD) / 2;
    }

    const kids = (indexes.childrenOf.get(personId) ?? []).filter((c) =>
      allowed.has(c) && !positions.has(c)
    );
    if (kids.length === 0) return;

    const kidWidths = kids.map((c) => widths.descendantTreeWidth(c));
    const totalKidWidth =
      kidWidths.reduce((a, b) => a + b, 0) +
      SLOT.SIB_GAP * (kids.length - 1);

    let cursorLeft = coupleCenter - totalKidWidth / 2;
    const kidY = roundPx((gen.get(kids[0]) ?? 0) * SLOT.ROW_H);
    for (let i = 0; i < kids.length; i++) {
      const cid = kids[i];
      const cw = kidWidths[i];
      const cardLeft = roundPx(cursorLeft + (cw - SLOT.SLOT_W) / 2);
      positions.set(cid, { x: cardLeft, y: kidY });
      placeDescendantsOf(cid, cardLeft);
      cursorLeft += cw + SLOT.SIB_GAP;
    }
  }
}
