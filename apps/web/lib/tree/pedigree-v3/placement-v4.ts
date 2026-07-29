import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { LineageRole, Side } from "./types";
import {
  placeDescendantOf,
  placeFocalGenSiblings,
  placeCousinSubtrees,
  placeSpouses,
  partnersShareAPlacedChild,
  unionPlacedChildren,
  bboxCenter,
} from "./placement-shared";
export type { SubtreeRange } from "./placement-shared";

// ─────────────────────────────────────────────────────────────────────
// V4 — Bottom-up Reingold-Tilford for focal-anchored pedigrees.
//
// V3's bug: it pre-allocated each person a "subtree width" slot and
// then placed the person inside that slot. When the slot was wider
// than the actual content, siblings ended up far apart (S5/S6).
// Compression couldn't recover because both siblings had over-sized
// slots.
//
// V4 reverses the dependency. Children are placed FIRST at their
// natural width (just `SLOT_W` for leaves, recursive bbox for
// subtrees). Parents are then positioned over their children's
// ACTUAL placed bbox. Slot widths emerge from real content; nothing
// is pre-allocated.
//
// Architecture:
//   1. Place all DESCENDANTS of focal bottom-up (deepest first).
//      Each subtree returns its (leftEdge, rightEdge, rootCenter).
//   2. Place focal at (0, focalY) — but we also need to know the
//      width of focal's own descendant subtree first. So in fact the
//      whole descendant subgraph is laid out starting at leftX=0 and
//      focal's center then becomes the anchor for ancestors.
//   3. For each gen above focal, bottom-up:
//      a. The gen-below-focal-gen row (immediate children) is
//         already placed by step 1.
//      b. For each parent at this gen, find their already-placed
//         children. Compute the parent's center as bbox-center of
//         their children. Resolve collisions in this gen left-to-right.
//   4. Cousins (subtrees of ancestor-siblings) are placed bottom-up
//      as their own subtree, then anchored adjacent to their main-
//      lineage cousin in the same gen.
//
// The recursive descendant pass, focal-sibling symmetry, cousin
// anchoring and spouse insertion live in placement-shared.ts (shared
// with placement-v5); only the greedy ancestor-row pass below is
// V4-specific.
// ─────────────────────────────────────────────────────────────────────

// Cap on the gap between an ancestor-row unit and its left neighbor.
// Without this cap, each unit anchors strictly over its descendants'
// bbox-center; when two unrelated couples have descendant subtrees that
// landed at distant x's during earlier placement passes, the parents
// inherit that gap. The user flagged the resulting dead space as
// nonsensical (1.10.png). 0 = adjacent (no dead space) — the user's
// preferred density. Trade-off: when this cap fires, the couple's bus
// to its (still-correct) drop-into-child grows by up to
// `desiredLeft - prevRight`. Lane-staggering and the existing claimLane
// handle the longer buses; the L-bend safety net handles any residual
// cross-family vertical coincidence.
const MAX_INTER_UNIT_GAP = 0;

export function placeV4(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  focalId: string
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();

  if (!allowed.has(focalId)) return positions;

  const focalY = roundPx((gen.get(focalId) ?? 0) * SLOT.ROW_H);

  // ── Step 1: place focal's descendants (recursive R-T) ────────────
  // We place focal's descendant subtree starting at x=0. The subtree
  // returns its bbox; we'll then offset everything so focal lands at x=0.
  const tmpPositions = new Map<string, { x: number; y: number }>();
  const visited = new Set<string>();

  // Place focal's descendants: recurse into each child first, then
  // position the parent over the children. The parent itself has no
  // "self" placement — it's done at this level by the caller of the
  // recursion. For focal itself, we handle the anchoring below.
  const focalDescendantRange = placeDescendantOf(
    focalId,
    /* leftX */ 0,
    tmpPositions,
    visited,
    indexes,
    allowed,
    gen
  );
  void focalDescendantRange;

  // Translate so focal sits at x=0 (its center, that is)
  const focalPos = tmpPositions.get(focalId);
  const focalDx = focalPos ? -focalPos.x : 0;
  for (const [id, p] of tmpPositions) {
    positions.set(id, {
      x: roundPx(p.x + focalDx),
      y: roundPx(p.y),
    });
  }

  // ── Step 2: place ancestors gen-by-gen, bottom-up ────────────────
  // For each gen above focal (in descending order of structural depth,
  // i.e. focalGen-1, focalGen-2, ...), find every placed child's
  // parent at this gen and place that parent over the child's bbox.
  const focalGen = gen.get(focalId) ?? 0;
  const maxAncestorGen = focalGen - 1;
  let minPlacedGen = maxAncestorGen;
  for (const [id, role] of roles) {
    if (role.kind === "ancestor" || role.kind === "ancestor-sibling") {
      const g = gen.get(id) ?? 0;
      if (g < minPlacedGen) minPlacedGen = g;
    }
  }

  // Also include focal's own gen — focal's siblings (depth-0
  // ancestor-siblings) are at the focal row and need placing adjacent
  // to focal.
  placeFocalGenSiblings(focalGen, indexes, allowed, gen, roles, positions);

  for (let g = maxAncestorGen; g >= minPlacedGen; g--) {
    placeAncestorRow(g, indexes, allowed, gen, roles, positions);
  }

  // ── Step 3: cousins ──────────────────────────────────────────────
  // For each ancestor-sibling (uncle/aunt), place their descendant
  // subtree adjacent to the spine. Done after ancestor rows so we know
  // where the ancestor-sibling card itself lies.
  placeCousinSubtrees(indexes, allowed, gen, roles, positions);

  // ── Step 4: spouses ──────────────────────────────────────────────
  // Place each `spouse(of=X)` adjacent to their already-placed partner X.
  // The classifier (lineage-roles.ts Step 4) classifies peripheral partners
  // here; without this pass they end up in `allowed` but never positioned,
  // which is the "Tanja missing" bug visible in v6.png.
  placeSpouses(indexes, allowed, roles, positions);

  // Final integer rounding pass (defensive)
  for (const [id, p] of positions) {
    positions.set(id, { x: roundPx(p.x), y: roundPx(p.y) });
  }

  void focalY;
  return positions;
}

// A row "unit" is either a single person or a couple (two persons
// who share at least one already-placed child and are partners in the
// data). Couples get placed as one unit centered over their kids;
// singles centered over theirs.
interface RowUnit {
  ids: string[];           // 1 or 2, sorted
  desiredCenter: number;   // bbox-center of their placed children
  width: number;           // total visual width of the unit
}

// Place every person at gen `g` who's not yet placed, by computing
// their center as the mean center of their already-placed children.
// Couples-with-shared-children are placed as a single unit centered
// over their shared children's bbox.
function placeAncestorRow(
  g: number,
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>
): void {
  const y = g * SLOT.ROW_H;

  const idsInGen: string[] = [];
  for (const [id, role] of roles) {
    if (positions.has(id)) continue;
    if ((gen.get(id) ?? 0) !== g) continue;
    if (role.kind !== "ancestor" && role.kind !== "ancestor-sibling")
      continue;
    idsInGen.push(id);
  }

  // Build unit set: couples first (pairs of unplaced persons in this
  // gen who are partnered AND share a placed child), then singles.
  //
  // Singles split into two groups:
  //   - WITH placed children: have a meaningful desiredCenter (bbox of
  //     their placed kids' centers). Sorted into the main placement
  //     loop where their position drives the row anchor.
  //   - WITHOUT placed children ("orphans"): typically ancestor-siblings
  //     whose descendants live in the cousin subtree placed later in
  //     step 3, OR ancestor-siblings whose descendants are filtered
  //     from the slice. Pre-fix: these got desiredCenter=0 from
  //     bboxCenter([]), which anchored the unit at canvas-x=0 and
  //     triggered the shift-everyone-left cascade, dragging focal-line
  //     ancestors off-center over focal (screenshot 1.19.png). Post-
  //     fix: orphans are placed adjacent to the row's left/right edge
  //     based on their inherited side, AFTER all with-children units
  //     have anchored the row.
  const consumed = new Set<string>();
  const withChildrenUnits: RowUnit[] = [];
  type OrphanUnit = { id: string; side: Side };
  const leftOrphans: OrphanUnit[] = [];
  const rightOrphans: OrphanUnit[] = [];
  const inGenSet = new Set(idsInGen);

  // Iterate sorted so couple formation is deterministic
  const sorted = idsInGen.slice().sort();
  for (const id of sorted) {
    if (consumed.has(id)) continue;
    // Find a partner in this gen who shares a placed child
    let partner: string | undefined;
    const partners = (indexes.partnersOf.get(id) ?? []).filter(
      (p) =>
        inGenSet.has(p) &&
        !consumed.has(p) &&
        allowed.has(p) &&
        partnersShareAPlacedChild(id, p, indexes, positions)
    );
    if (partners.length > 0) partner = partners.sort()[0];

    if (partner !== undefined) {
      const ids = id < partner ? [id, partner] : [partner, id];
      consumed.add(ids[0]);
      consumed.add(ids[1]);
      // Children's bbox = union of both partners' placed children's centers
      const sharedChildren = unionPlacedChildren(ids, indexes, positions);
      const center = bboxCenter(sharedChildren, positions);
      withChildrenUnits.push({
        ids,
        desiredCenter: center,
        width: SLOT.SLOT_W * 2 + SLOT.COUPLE_GAP,
      });
    } else {
      consumed.add(id);
      const children = (indexes.childrenOf.get(id) ?? []).filter((c) =>
        positions.has(c)
      );
      if (children.length > 0) {
        const center = bboxCenter(children, positions);
        withChildrenUnits.push({
          ids: [id],
          desiredCenter: center,
          width: SLOT.SLOT_W,
        });
      } else {
        const role = roles.get(id);
        const side: Side =
          role && role.kind === "ancestor-sibling" ? role.side : "right";
        if (side === "left") leftOrphans.push({ id, side });
        else rightOrphans.push({ id, side });
      }
    }
  }

  // Sort with-children by desired-x then id-asc
  withChildrenUnits.sort(
    (a, b) =>
      a.desiredCenter - b.desiredCenter ||
      (a.ids[0] < b.ids[0] ? -1 : 1)
  );

  // Anchor-then-shift-everything-left placement.
  //
  // Old cursor-cascade pushed conflicting units RIGHT past their desired
  // position. Result: couple desyncs from children → long bus →
  // x-overlap → claimLane bumps to 2-px-adjacent lane → visually merged.
  //
  // Tried shifting just one unit's subtree, but that breaks couple
  // partners that bridge subtrees (e.g., Dad's parents shifted but Mom
  // and her parents didn't, splitting the Dad+Mom couple).
  //
  // Final approach: when unit i conflicts with the previous unit, shift
  // EVERYTHING already placed LEFT by the conflict amount. Couples stay
  // intact, every unit stays centered over its children, the canvas just
  // grows leftward. Final translation restores focal's anchor.
  type PlacedUnit = { ids: string[]; left: number; width: number };
  const placed: PlacedUnit[] = [];

  function shiftEveryone(dx: number): void {
    if (dx === 0) return;
    for (const [id, p] of positions) {
      positions.set(id, { x: roundPx(p.x + dx), y: p.y });
    }
    for (const prev of placed) {
      prev.left += dx;
    }
  }

  for (const u of withChildrenUnits) {
    const desiredLeft = u.desiredCenter - u.width / 2;

    const prevRight =
      placed.length === 0
        ? -Infinity
        : placed[placed.length - 1].left + placed[placed.length - 1].width;
    const minLeftAllowed = prevRight + SLOT.SIB_GAP;

    let placedLeft: number;
    if (desiredLeft >= minLeftAllowed) {
      // No conflict. For all units AFTER the first, cap from above so
      // the unit doesn't sit more than MAX_INTER_UNIT_GAP past the
      // previous unit's right edge. The first unit (placed.length === 0)
      // has no neighbor and skips the cap — it anchors purely at its
      // desired position. When `desiredLeft` is reasonable the cap is
      // a no-op; when it's far past the cap (e.g. a couple whose
      // descendant subtree landed across the canvas), we accept a
      // longer bus to keep the row visually compact.
      placedLeft =
        placed.length === 0
          ? desiredLeft
          : Math.min(desiredLeft, prevRight + MAX_INTER_UNIT_GAP);
    } else {
      // Conflict: shift everything already placed LEFT by the overlap.
      // The current unit then sits at its desired position.
      const shift = desiredLeft - minLeftAllowed; // negative
      shiftEveryone(shift);
      placedLeft = desiredLeft;
    }

    if (u.ids.length === 1) {
      positions.set(u.ids[0], { x: roundPx(placedLeft), y });
    } else {
      positions.set(u.ids[0], { x: roundPx(placedLeft), y });
      positions.set(u.ids[1], {
        x: roundPx(placedLeft + SLOT.SLOT_W + SLOT.COUPLE_GAP),
        y,
      });
    }

    placed.push({ ids: u.ids, left: placedLeft, width: u.width });
  }

  // Orphan pass: place units with no placed children at the row edges.
  // Left-side orphans stack to the left of the row's leftmost unit;
  // right-side orphans stack to the right of the row's rightmost unit.
  // If the row has no with-children anchor (all units are orphans),
  // anchor at x=0 and stack outward in both directions.
  if (leftOrphans.length > 0 || rightOrphans.length > 0) {
    let rowLeft: number;
    let rowRight: number;
    if (placed.length === 0) {
      rowLeft = 0;
      rowRight = 0;
    } else {
      rowLeft = placed[0].left;
      rowRight = placed[placed.length - 1].left + placed[placed.length - 1].width;
      for (const p of placed) {
        if (p.left < rowLeft) rowLeft = p.left;
        const right = p.left + p.width;
        if (right > rowRight) rowRight = right;
      }
    }

    leftOrphans.sort((a, b) => (a.id < b.id ? -1 : 1));
    let cursor = rowLeft;
    // Reverse so the alphabetically-first orphan ends furthest left
    // (deterministic stacking, mirrors the right-orphan ordering).
    for (let i = leftOrphans.length - 1; i >= 0; i--) {
      cursor -= SLOT.SLOT_W + SLOT.SIB_GAP;
      positions.set(leftOrphans[i].id, { x: roundPx(cursor), y });
    }

    rightOrphans.sort((a, b) => (a.id < b.id ? -1 : 1));
    cursor = rowRight + SLOT.SIB_GAP;
    for (const o of rightOrphans) {
      positions.set(o.id, { x: roundPx(cursor), y });
      cursor += SLOT.SLOT_W + SLOT.SIB_GAP;
    }
  }
}
