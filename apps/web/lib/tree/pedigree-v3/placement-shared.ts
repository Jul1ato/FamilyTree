import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { LineageRole, Side } from "./types";

// ─────────────────────────────────────────────────────────────────────
// Placement helpers shared by placement-v4 (rule-based) and
// placement-v5 (PAV constraint solver). These are the sub-passes that
// V5 subsumes unchanged: recursive descendant placement, focal-gen
// sibling symmetry, cousin subtree anchoring and peripheral-spouse
// insertion. Moved verbatim from placement-v4.ts — behavior changes
// here affect BOTH algorithms and every layout snapshot.
// ─────────────────────────────────────────────────────────────────────

export const HALF_CARD = SLOT.SLOT_W / 2;

export interface SubtreeRange {
  left: number;
  right: number;
  rootCenter: number;
}

// Recursively place a person and their descendants. Returns the
// subtree's [left, right] bounds in canvas-x coords.
export function placeDescendantOf(
  personId: string,
  leftX: number,
  positions: Map<string, { x: number; y: number }>,
  visited: Set<string>,
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>
): SubtreeRange {
  if (visited.has(personId) || !allowed.has(personId)) {
    // Already placed, or filtered out — return zero range
    if (positions.has(personId)) {
      const p = positions.get(personId)!;
      return {
        left: p.x,
        right: p.x + SLOT.SLOT_W,
        rootCenter: p.x + HALF_CARD,
      };
    }
    return { left: leftX, right: leftX, rootCenter: leftX };
  }
  visited.add(personId);

  const personY = (gen.get(personId) ?? 0) * SLOT.ROW_H;
  const children = (indexes.childrenOf.get(personId) ?? []).filter(
    (c) => allowed.has(c) && !visited.has(c)
  );

  if (children.length === 0) {
    // Leaf — place at leftX
    positions.set(personId, { x: leftX, y: personY });
    return {
      left: leftX,
      right: leftX + SLOT.SLOT_W,
      rootCenter: leftX + HALF_CARD,
    };
  }

  // Place children left-to-right
  let cursor = leftX;
  let firstChildLeft = leftX;
  let lastChildRight = leftX;
  let firstChildCenter = leftX + HALF_CARD;
  let lastChildCenter = leftX + HALF_CARD;

  for (let i = 0; i < children.length; i++) {
    const cid = children[i];
    const range = placeDescendantOf(
      cid,
      cursor,
      positions,
      visited,
      indexes,
      allowed,
      gen
    );
    if (i === 0) {
      firstChildLeft = range.left;
      firstChildCenter = range.rootCenter;
    }
    lastChildRight = range.right;
    lastChildCenter = range.rootCenter;
    cursor = range.right + SLOT.SIB_GAP;
  }

  // Position person centered over children's *root centers* (not
  // bbox edges) so single-child trees stay vertically aligned.
  const personCenter = (firstChildCenter + lastChildCenter) / 2;
  const personLeft = personCenter - HALF_CARD;
  positions.set(personId, { x: personLeft, y: personY });

  return {
    left: Math.min(firstChildLeft, personLeft),
    right: Math.max(lastChildRight, personLeft + SLOT.SLOT_W),
    rootCenter: personCenter,
  };
}

// Place focal-gen ancestor-siblings (focal's siblings) symmetrically
// around the existing focal-row group.
//
// Pre-fix: every sibling was appended to the right of the rightmost
// existing card. With N siblings, the [focal + siblings] group's
// bbox-center sat ~N*HALF_CARD to the right of focal. Subsequent
// ancestor rows centered each generation's parents over this shifted
// group bbox, so the entire upstream tree drifted rightward — visible
// as the lopsided layout in screenshot 1.20.png.
//
// Post-fix: split siblings evenly. With N siblings, ⌊N/2⌋ go to the
// left of the existing group, ⌈N/2⌉ go to the right (sorted by id).
// For N=1 the single sibling still goes on the right (preserves
// nuclear-family fixture's expected behavior). For even N the group
// bbox-center exactly matches focal's center, eliminating the drift.
export function placeFocalGenSiblings(
  focalGen: number,
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>
): void {
  const y = focalGen * SLOT.ROW_H;
  const idsToPlace: string[] = [];
  for (const [id, role] of roles) {
    if (positions.has(id)) continue;
    if (role.kind !== "ancestor-sibling") continue;
    if ((gen.get(id) ?? 0) !== focalGen) continue;
    idsToPlace.push(id);
  }
  if (idsToPlace.length === 0) return;

  // Find existing cards in this row to determine where to place
  const existing: { id: string; x: number }[] = [];
  for (const [id, pos] of positions) {
    if (pos.y === y) existing.push({ id, x: pos.x });
  }
  existing.sort((a, b) => a.x - b.x);

  const sortedIds = idsToPlace.slice().sort();
  const half = Math.floor(sortedIds.length / 2);
  const leftSibs = sortedIds.slice(0, half);
  const rightSibs = sortedIds.slice(half);

  if (existing.length === 0) {
    // No focal-row anchor — degenerate case. Anchor first sibling at 0
    // and stack outward.
    let cursor = 0;
    for (const id of sortedIds) {
      positions.set(id, { x: cursor, y });
      cursor += SLOT.SLOT_W + SLOT.SIB_GAP;
    }
  } else {
    const leftAnchor = existing[0].x;
    const rightAnchor = existing[existing.length - 1].x + SLOT.SLOT_W;

    // Left-side siblings: place leftward, in REVERSE alphabetical order
    // so that the alphabetically-first sibling ends furthest left
    // (deterministic, mirrors right-side ordering).
    let cursor = leftAnchor;
    for (let i = leftSibs.length - 1; i >= 0; i--) {
      cursor -= SLOT.SLOT_W + SLOT.SIB_GAP;
      positions.set(leftSibs[i], { x: cursor, y });
    }

    // Right-side siblings: place rightward, in alphabetical order.
    cursor = rightAnchor + SLOT.SIB_GAP;
    for (const id of rightSibs) {
      positions.set(id, { x: cursor, y });
      cursor += SLOT.SLOT_W + SLOT.SIB_GAP;
    }
  }

  void allowed;
  void indexes;
}

export function partnersShareAPlacedChild(
  a: string,
  b: string,
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): boolean {
  const aKids = indexes.childrenOf.get(a) ?? [];
  const bKidSet = new Set(indexes.childrenOf.get(b) ?? []);
  for (const k of aKids) {
    if (bKidSet.has(k) && positions.has(k)) return true;
  }
  return false;
}

export function unionPlacedChildren(
  parentIds: string[],
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): string[] {
  const seen = new Set<string>();
  for (const pid of parentIds) {
    for (const c of indexes.childrenOf.get(pid) ?? []) {
      if (positions.has(c)) seen.add(c);
    }
  }
  return Array.from(seen);
}

export function bboxCenter(
  ids: string[],
  positions: Map<string, { x: number; y: number }>
): number {
  if (ids.length === 0) return 0;
  let min = Infinity;
  let max = -Infinity;
  for (const id of ids) {
    const p = positions.get(id);
    if (!p) continue;
    const c = p.x + HALF_CARD;
    if (c < min) min = c;
    if (c > max) max = c;
  }
  if (min === Infinity) return 0;
  return (min + max) / 2;
}

// Place cousins (descendants of ancestor-siblings). Each cousin's
// subtree was already placed if they're descendants reachable via
// placeDescendantOf. But for cousins under an ancestor-sibling, the
// ancestor-sibling itself wasn't a focal-descendant target — so their
// subtree wasn't placed by Step 1. Place them now.
export function placeCousinSubtrees(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>,
  opts: { trueOverlap?: boolean } = {}
): void {
  // Collision handling has two modes:
  //
  // V4 (default): a subtree must clear the RIGHTMOST intruding card in
  // every row it touches — even when its target position is entirely
  // in free space to the left. This over-constraint is why uncles'
  // cousin subtrees get shoved right of the focal descendants (the
  // 780px PUncle misalignment in the cousins fixture baseline). Kept
  // as the ORIGINAL verbatim full scan (fresh per subtree, self-
  // excluding via otherId === cid) so V4's golden snapshots stay
  // frozen even on re-placement/intermarriage shapes — an incremental
  // row-max cache is NOT equivalent there, because it can neither
  // exclude the moving card's own stale position nor forget a
  // previously-overwritten x. V4 is frozen legacy; it gets parity,
  // not speed.
  //
  // V5 (trueOverlap): a subtree only shifts right when a card would
  // ACTUALLY overlap an existing card, so cousins center under their
  // parent whenever the space is genuinely free.
  const trueOverlap = opts.trueOverlap === true;

  // V5 path: sorted occupied xs per row, kept as an EXACT multiset of
  // the current positions map — entries are removed when a card is
  // about to be moved and re-inserted at its new x, so stale entries
  // can never block (or phantom-block) a later subtree.
  const xsByY = new Map<number, number[]>();
  if (trueOverlap) {
    for (const [, p] of positions) {
      const arr = xsByY.get(p.y);
      if (arr) arr.push(p.x);
      else xsByY.set(p.y, [p.x]);
    }
    for (const arr of xsByY.values()) arr.sort((a, b) => a - b);
  }

  const CLEAR = SLOT.SLOT_W + SLOT.SIB_GAP;

  // Minimal clear x ≥ targetX for a card at row `y`: targetX itself
  // when free, else the first slot after the packed run containing the
  // binding intruder. Walking the run in one step (instead of jumping
  // one card per round) keeps the shift loop O(gaps tried) rather than
  // O(cards traversed) on densely packed 13k-person rows.
  function clearPosition(y: number, targetX: number): number {
    const arr = xsByY.get(y);
    if (!arr || arr.length === 0) return targetX;
    // Rightmost index with arr[i] < targetX + CLEAR
    let lo = 0;
    let hi = arr.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < targetX + CLEAR) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (idx === -1 || arr[idx] <= targetX - CLEAR) return targetX;
    // arr[idx] truly intrudes. A candidate slot arr[j] + CLEAR is only
    // clear when the next card is at least 2*CLEAR away.
    let j = idx;
    while (j + 1 < arr.length && arr[j + 1] - arr[j] < 2 * CLEAR) j++;
    return arr[j] + CLEAR;
  }

  function insertSorted(y: number, x: number): void {
    const arr = xsByY.get(y);
    if (!arr) {
      xsByY.set(y, [x]);
      return;
    }
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    arr.splice(lo, 0, x);
  }

  function removeSorted(y: number, x: number): void {
    const arr = xsByY.get(y);
    if (!arr) return;
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    if (lo < arr.length && arr[lo] === x) arr.splice(lo, 1);
  }

  // For each ancestor-sibling already placed in Step 2, recurse into
  // their descendant subtree. The ancestor-sibling's x is fixed (set
  // by the ancestor-row pass); we anchor their kids' subtree under them.
  for (const [id, role] of roles) {
    if (role.kind !== "ancestor-sibling") continue;
    if (!positions.has(id)) continue;
    const personPos = positions.get(id)!;
    const children = (indexes.childrenOf.get(id) ?? []).filter(
      (c) => allowed.has(c) && !positions.has(c)
    );
    if (children.length === 0) continue;

    // Recursively place children (which may themselves have
    // descendants — cousins-once-removed etc).
    const visited = new Set<string>();
    // Anchor leftX at the ancestor-sibling's center - half subtree
    // width. We don't know subtree width upfront; place starting at
    // x=0 then translate.
    const tmpPos = new Map<string, { x: number; y: number }>();
    let cursor = 0;
    let firstCenter = 0;
    let lastCenter = 0;
    for (let i = 0; i < children.length; i++) {
      const r = placeDescendantOf(
        children[i],
        cursor,
        tmpPos,
        visited,
        indexes,
        allowed,
        gen
      );
      if (i === 0) firstCenter = r.rootCenter;
      lastCenter = r.rootCenter;
      cursor = r.right + SLOT.SIB_GAP;
    }
    const childrenCenter = (firstCenter + lastCenter) / 2;
    const personCenter = personPos.x + HALF_CARD;
    let dx = personCenter - childrenCenter;

    if (trueOverlap) {
      // Cards this subtree is about to move must not block it (or any
      // later check) at their STALE positions — drop them from the
      // multiset now; they are re-inserted at their new x below.
      for (const [cid] of tmpPos) {
        const old = positions.get(cid);
        if (old) removeSorted(old.y, old.x);
      }
      // Shift right only past cards the subtree would actually
      // overlap. Each round either finds the layout free or jumps
      // past at least one existing card, so the loop terminates in at
      // most O(row cards) rounds (typically 0–1).
      for (;;) {
        let need = 0;
        for (const [, p] of tmpPos) {
          const n = clearPosition(p.y, p.x + dx) - (p.x + dx);
          if (n > need) need = n;
        }
        if (need === 0) break;
        dx += need;
      }
    } else {
      // ORIGINAL V4 collision scan, verbatim: every already-placed
      // card at the same y demands targetX >= otherX + SLOT_W +
      // SIB_GAP; the card's own stale entry is excluded. Quadratic,
      // deliberately — see the parity note at the top of the function.
      let collisionShift = 0;
      for (const [cid, p] of tmpPos) {
        const targetX = p.x + dx;
        for (const [otherId, otherPos] of positions) {
          if (otherId === cid) continue;
          if (otherPos.y !== p.y) continue;
          const minLeft = otherPos.x + SLOT.SLOT_W + SLOT.SIB_GAP;
          if (targetX < minLeft) {
            const need = minLeft - targetX;
            if (need > collisionShift) collisionShift = need;
          }
        }
      }
      dx += collisionShift;
    }

    for (const [cid, p] of tmpPos) {
      const x = roundPx(p.x + dx);
      const y = roundPx(p.y);
      positions.set(cid, { x, y });
      if (trueOverlap) insertSorted(y, x);
    }
  }
}

// Place each `spouse(of=X)` adjacent to their already-placed partner X.
//
// Algorithm: pick a side (the one opposite any existing partner of X, so
// peripheral spouses don't end up between X and their main partner), then
// open a SLOT_W-wide gap in the row by shifting everything beyond X on that
// side outward by SLOT_W. The partner X never moves. The new spouse goes
// in the opened slot directly adjacent to X.
export function placeSpouses(
  indexes: TreeIndexes,
  allowed: Set<string>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>
): void {
  // Collect spouse-role people whose partner X is already placed.
  const toPlace: Array<{ spouseId: string; partnerId: string }> = [];
  for (const [id, role] of roles) {
    if (role.kind !== "spouse") continue;
    if (positions.has(id)) continue;
    if (!positions.has(role.of)) continue;
    toPlace.push({ spouseId: id, partnerId: role.of });
  }
  toPlace.sort((a, b) => (a.spouseId < b.spouseId ? -1 : 1));

  // Row membership by y, so opening a gap only touches the affected
  // row instead of scanning every placed card per spouse (which was
  // O(spouses × cards) — seconds on 13k-person trees). Rows only ever
  // gain members here (the new spouse, at the partner's y), and every
  // shift is an independent per-card comparison, so bucketing cannot
  // change the result.
  const rowIds = new Map<number, string[]>();
  for (const [id, p] of positions) {
    const arr = rowIds.get(p.y);
    if (arr) arr.push(id);
    else rowIds.set(p.y, [id]);
  }
  const addToRow = (id: string, y: number): void => {
    const arr = rowIds.get(y);
    if (arr) arr.push(id);
    else rowIds.set(y, [id]);
  };

  for (const { spouseId, partnerId } of toPlace) {
    if (!allowed.has(spouseId)) continue;
    const partnerPos = positions.get(partnerId)!;
    const y = partnerPos.y;

    // Side choice: if X already has a partner to its right or left, the
    // new spouse goes on the OPPOSITE side so the existing couple stays
    // visually intact.
    const placedPartners = (indexes.partnersOf.get(partnerId) ?? []).filter(
      (pid) => pid !== spouseId && positions.has(pid) && positions.get(pid)!.y === y
    );
    let placeOnLeft: boolean;
    if (placedPartners.length === 0) {
      placeOnLeft = false; // default: right
    } else {
      // If ANY existing partner is to the right of X → put new one on the left.
      // Otherwise → right.
      const anyRight = placedPartners.some(
        (pid) => positions.get(pid)!.x > partnerPos.x
      );
      placeOnLeft = anyRight;
    }

    // Open a SLOT_W gap on the chosen side of X. X stays put.
    const row = rowIds.get(y) ?? [];
    if (placeOnLeft) {
      // Shift every card strictly LEFT of X further left by SLOT_W.
      for (const otherId of row) {
        if (otherId === partnerId || otherId === spouseId) continue;
        const otherPos = positions.get(otherId)!;
        if (otherPos.x < partnerPos.x) {
          positions.set(otherId, {
            x: roundPx(otherPos.x - SLOT.SLOT_W),
            y: otherPos.y,
          });
        }
      }
      // Place spouse immediately to the left of X.
      positions.set(spouseId, {
        x: roundPx(partnerPos.x - SLOT.SLOT_W),
        y: roundPx(y),
      });
    } else {
      // Shift every card strictly RIGHT of X further right by SLOT_W.
      for (const otherId of row) {
        if (otherId === partnerId || otherId === spouseId) continue;
        const otherPos = positions.get(otherId)!;
        if (otherPos.x > partnerPos.x) {
          positions.set(otherId, {
            x: roundPx(otherPos.x + SLOT.SLOT_W),
            y: otherPos.y,
          });
        }
      }
      positions.set(spouseId, {
        x: roundPx(partnerPos.x + SLOT.SLOT_W),
        y: roundPx(y),
      });
    }
    addToRow(spouseId, roundPx(y));
  }

  void allowed;
}

// Re-exported for placement modules that need the side type without
// importing types.ts directly.
export type { Side };
