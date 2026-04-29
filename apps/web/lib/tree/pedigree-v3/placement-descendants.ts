import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { WidthCalculator } from "./widths";

// Phase 5 — Descendant placement (recursive walk down from focal).
//
// Mirror of Phase 4 but going down. Each person's children are placed
// in a row below them, centered around the parent's card center.
// Sibling order is the children's order in `childrenOf`. Each child's
// horizontal slot is its `descendantTreeWidth` so its own subtree
// fits inside.
//
// The focal is assumed already placed (by Phase 4). This phase fills
// in `positions` for every descendant in `allowed`.
//
// Couples-as-units: when a person who is being placed has a partner
// in `allowed`, the partner is placed adjacent (right of them, with
// COUPLE_GAP). The couple's combined width is what their parent
// reserved. Children of THIS person hang below the couple's midpoint.
//
// Cycle protection via `placed` set; identical to Phase 4 pattern.

const HALF_CARD = SLOT.SLOT_W / 2;

export function placeDescendants(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  widths: WidthCalculator,
  positions: Map<string, { x: number; y: number }>,
  focalId: string
): void {
  if (!positions.has(focalId)) return;
  walkDown(focalId);

  function primaryPartner(personId: string): string | undefined {
    const partners = (indexes.partnersOf.get(personId) ?? []).filter((p) =>
      allowed.has(p)
    );
    return partners[0];
  }

  function walkDown(personId: string): void {
    const personPos = positions.get(personId);
    if (!personPos) return;
    const personCenter = personPos.x + HALF_CARD;

    // If this person has a partner not yet placed, place them adjacent.
    const partner = primaryPartner(personId);
    let coupleCenter = personCenter;
    if (partner !== undefined && !positions.has(partner)) {
      const partnerCardLeft = roundPx(personPos.x + SLOT.SLOT_W + SLOT.COUPLE_GAP);
      const partnerY = roundPx(
        (gen.get(partner) ?? gen.get(personId) ?? 0) * SLOT.ROW_H
      );
      positions.set(partner, { x: partnerCardLeft, y: partnerY });
      coupleCenter = (personCenter + partnerCardLeft + HALF_CARD) / 2;
    } else if (partner !== undefined && positions.has(partner)) {
      const partnerPos = positions.get(partner)!;
      coupleCenter = (personCenter + partnerPos.x + HALF_CARD) / 2;
    }

    const children = (indexes.childrenOf.get(personId) ?? []).filter((c) =>
      allowed.has(c)
    );
    if (children.length === 0) return;

    // Compute total width of children row.
    const childWidths = children.map((c) => widths.descendantTreeWidth(c));
    const totalChildWidth =
      childWidths.reduce((a, b) => a + b, 0) +
      SLOT.SIB_GAP * (children.length - 1);

    // Children row starts at couple-center - totalChildWidth/2.
    let cursorLeft = coupleCenter - totalChildWidth / 2;
    const childY = roundPx((gen.get(children[0]) ?? 0) * SLOT.ROW_H);

    for (let i = 0; i < children.length; i++) {
      const cid = children[i];
      const cWidth = childWidths[i];
      const childCardLeft = roundPx(cursorLeft + (cWidth - SLOT.SLOT_W) / 2);
      if (!positions.has(cid)) {
        positions.set(cid, { x: childCardLeft, y: childY });
        walkDown(cid);
      }
      cursorLeft += cWidth + SLOT.SIB_GAP;
    }
  }
}
