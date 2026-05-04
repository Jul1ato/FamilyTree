import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";

// Bottom-up compression pass.
//
// After the top-down ancestor placement, the layout is wide because
// each parent's slot was sized by their `ancestorTreeWidth` (the
// binary fan-out of their own ancestors above them). Visually this
// pushes siblings far apart even when their actual descendant
// subtrees are narrow.
//
// This pass walks gens from deepest (most positive y) up to the
// root (smallest y). For each parent at gen N, compute the bbox of
// their already-placed children at gen N+1 (or further down). Shift
// the parent's center to align with that children's-bbox-center.
// Then resolve collisions in the parent's gen so the shift doesn't
// overlap siblings.
//
// Three iterations should converge for typical trees. Each iteration
// is O(N + edges).

export function compressLayout(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>,
  iterations = 3
): void {
  const HALF_CARD = SLOT.SLOT_W / 2;

  for (let iter = 0; iter < iterations; iter++) {
    // Group ids by y row, sorted with deepest first.
    const byY = new Map<number, string[]>();
    for (const [id, pos] of positions) {
      const arr = byY.get(pos.y);
      if (arr) arr.push(id);
      else byY.set(pos.y, [id]);
    }
    const sortedYs = Array.from(byY.keys()).sort((a, b) => b - a);

    let movedAny = false;

    for (const y of sortedYs) {
      const idsInRow = byY.get(y)!.slice();
      // For each person in this row, compute desired-x = mean of
      // their children's centers. If they have no children placed,
      // skip.
      for (const id of idsInRow) {
        const placedChildren = (indexes.childrenOf.get(id) ?? []).filter((c) =>
          positions.has(c)
        );
        if (placedChildren.length === 0) continue;
        let sum = 0;
        let count = 0;
        for (const cid of placedChildren) {
          const cp = positions.get(cid)!;
          if (cp.y <= y) continue; // only count children below
          sum += cp.x + HALF_CARD;
          count++;
        }
        if (count === 0) continue;
        const desiredCenter = sum / count;
        const currentPos = positions.get(id)!;
        const desiredX = roundPx(desiredCenter - HALF_CARD);
        if (desiredX !== currentPos.x) {
          positions.set(id, { x: desiredX, y: currentPos.y });
          movedAny = true;
        }
      }

      // After all desired-x set, resolve collisions in this row.
      // Sort by x, then sweep left-to-right ensuring no overlap.
      idsInRow.sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);
      for (let i = 1; i < idsInRow.length; i++) {
        const prev = positions.get(idsInRow[i - 1])!;
        const cur = positions.get(idsInRow[i])!;
        const minLeft = prev.x + SLOT.SLOT_W + SLOT.SIB_GAP;
        if (cur.x < minLeft) {
          const shift = minLeft - cur.x;
          // Shift this and every subsequent in row.
          for (let j = i; j < idsInRow.length; j++) {
            const id = idsInRow[j];
            const p = positions.get(id)!;
            positions.set(id, { x: p.x + shift, y: p.y });
          }
          movedAny = true;
        }
      }
    }

    if (!movedAny) break; // converged
  }
}
