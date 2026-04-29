import { SLOT } from "./types";

// Phase 7.5 — Collision resolution.
//
// Runs after Phase 4-6 placements. Scans all cards row by row; if any
// two cards would overlap (right edge of A > left edge of B in same y
// row), shifts B (and everything else right of it in the row) just
// enough to restore minimum spacing. Preserves relative ordering.
//
// Minimum spacing between adjacent unrelated cards = SLOT.SLOT_W + GROUP_GAP.
// Spacing between same-couple cards is preserved (we detect via a
// `coupledIds` set passed in — those pairs are not separated).
//
// This is a cheap O(N log N) sort-and-sweep per row. It's a safety
// net for the emergent case where two lineages' placement walks
// produce same-gen cards that happen to land too close. Without
// this pass, two unrelated ancestors at the same gen could touch.

export function resolveCollisions(
  positions: Map<string, { x: number; y: number }>,
  coupledIds: Set<string>
): void {
  // Group ids by y row.
  const byY = new Map<number, string[]>();
  for (const [id, pos] of positions) {
    const arr = byY.get(pos.y);
    if (arr) arr.push(id);
    else byY.set(pos.y, [id]);
  }

  // Pre-build a "is this id in a couple with this other id" check
  // by storing couple-pairs as a sorted-key set.
  // The caller passes coupledIds = set of "id1|id2" sorted pairs.

  for (const [, ids] of byY) {
    // Sort by current x (left edge).
    ids.sort((a, b) => positions.get(a)!.x - positions.get(b)!.x);

    for (let i = 1; i < ids.length; i++) {
      const prevId = ids[i - 1];
      const curId = ids[i];
      const prev = positions.get(prevId)!;
      const cur = positions.get(curId)!;

      // Determine min gap: if previous and current are a couple
      // (paired in coupledIds), allow tight COUPLE_GAP. Otherwise
      // require GROUP_GAP between cards.
      const pairKey = prevId < curId ? `${prevId}|${curId}` : `${curId}|${prevId}`;
      const minGap = coupledIds.has(pairKey)
        ? SLOT.COUPLE_GAP
        : SLOT.GROUP_GAP;

      const minLeft = prev.x + SLOT.SLOT_W + minGap;
      if (cur.x < minLeft) {
        const shift = minLeft - cur.x;
        // Shift this and every subsequent card in the row right by `shift`.
        for (let j = i; j < ids.length; j++) {
          const id = ids[j];
          const p = positions.get(id)!;
          positions.set(id, { x: p.x + shift, y: p.y });
        }
      }
    }
  }
}

export function buildCoupledIds(
  parentsOfBlocks: Array<{ parents: string[]; children: string[] }>
): Set<string> {
  const out = new Set<string>();
  for (const { parents } of parentsOfBlocks) {
    if (parents.length !== 2) continue;
    const [a, b] = parents;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    out.add(k);
  }
  return out;
}
