import type { TreeIndexes } from "../indexes";
import { SLOT } from "./types";

// Phase 2 — Subtree width computation.
//
// Each ancestor's "tree width" is the horizontal footprint their
// vertical column needs. It's the max of:
//   • their own card width (or couple width if partnered)
//   • the combined width of their parents above (left + COUPLE_GAP + right)
// Computed bottom-up via memoized recursion.
//
// Each descendant's "tree width" is the horizontal footprint their
// subtree needs below them. Same idea: max of own (couple) width and
// children's combined widths.
//
// Cycle protection: in-flight `visited` set short-circuits any back
// edges in adversarial data; memoized results are reused.
//
// These widths drive Phase 4 (ancestor placement) — when placing two
// parents above a child at (anchorX, anchorY), we need to know how
// far apart to space them so their respective subtrees don't collide.

export interface WidthCalculator {
  ancestorTreeWidth(personId: string): number;
  descendantTreeWidth(personId: string): number;
}

export function computeWidths(
  indexes: TreeIndexes,
  allowed: Set<string>
): WidthCalculator {
  const ancestorMemo = new Map<string, number>();
  const descendantMemo = new Map<string, number>();

  function primaryPartner(personId: string): string | undefined {
    const partners = (indexes.partnersOf.get(personId) ?? []).filter((p) =>
      allowed.has(p)
    );
    return partners[0];
  }

  function ancestorTreeWidth(
    personId: string,
    visited: Set<string> = new Set()
  ): number {
    const cached = ancestorMemo.get(personId);
    if (cached !== undefined) return cached;
    if (visited.has(personId)) return SLOT.SLOT_W;
    visited.add(personId);

    const parents = (indexes.parentsOf.get(personId) ?? []).filter((p) =>
      allowed.has(p)
    );
    let width: number;
    if (parents.length === 0) {
      width = SLOT.SLOT_W;
    } else if (parents.length === 1) {
      width = Math.max(SLOT.SLOT_W, ancestorTreeWidth(parents[0], visited));
    } else {
      const p1Width = ancestorTreeWidth(parents[0], visited);
      const p2Width = ancestorTreeWidth(parents[1], visited);
      width = Math.max(SLOT.SLOT_W, p1Width + SLOT.COUPLE_GAP + p2Width);
    }

    visited.delete(personId);
    ancestorMemo.set(personId, width);
    return width;
  }

  function descendantTreeWidth(
    personId: string,
    visited: Set<string> = new Set()
  ): number {
    const cached = descendantMemo.get(personId);
    if (cached !== undefined) return cached;
    if (visited.has(personId)) return SLOT.SLOT_W;
    visited.add(personId);

    const partner = primaryPartner(personId);
    const partnerInAllowed = partner !== undefined && allowed.has(partner);
    const selfWidth = partnerInAllowed
      ? SLOT.SLOT_W * 2 + SLOT.COUPLE_GAP
      : SLOT.SLOT_W;

    const children = (indexes.childrenOf.get(personId) ?? []).filter((c) =>
      allowed.has(c)
    );

    let width: number;
    if (children.length === 0) {
      width = selfWidth;
    } else {
      let childrenTotal = 0;
      for (const cid of children) {
        childrenTotal += descendantTreeWidth(cid, visited);
      }
      childrenTotal += SLOT.SIB_GAP * (children.length - 1);
      width = Math.max(selfWidth, childrenTotal);
    }

    visited.delete(personId);
    descendantMemo.set(personId, width);
    return width;
  }

  return { ancestorTreeWidth, descendantTreeWidth };
}
