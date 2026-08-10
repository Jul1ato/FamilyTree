import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { LineageRole } from "./types";
import { HALF_CARD } from "./placement-shared";
import type { SubtreeRange } from "./placement-shared";
import { compareSpousesChronological } from "./marriage-order";

// ─────────────────────────────────────────────────────────────────────
// V5.1 — spouse-aware descendant / cousin placement.
//
// The bug this replaces: V5 kept using the shared V4 sub-passes for
// every row at or below the focal, and `placeSpouses`
// (placement-shared.ts:431-528) ran as V5's LAST step. For each
// `spouse(of=X)` it opens a slot by shifting every card in X's row
// strictly beyond X by ±260 px, and nothing re-centers afterwards. So
// a descendant couple's midpoint — which is what edge-routing draws
// the trunk from (edge-routing.ts:311-314) — ended up 0.5 to 5.5 slots
// away from its children's center even when the symmetric spot was
// completely free.
//
// The fix is the insight V5 already applies to ancestor rows
// (placement-v5.ts:47-49): SPOUSES JOIN THEIR PARTNER'S UNIT AT
// FORMATION TIME. A "unit" is one blood card plus its married-in
// spouses, laid out as a single atom with ONE degree of freedom. We
// then place that atom so its per-family TRUNK — not the blood card —
// lands on the children's center. Nothing shifts a solved row
// afterwards, so nothing needs re-centering.
//
// Ground truth for "where is the trunk" is edge-routing, not intuition
// (edge-routing.ts:259-269, :300-303, :311-314):
//   parents-set = the child's PLACED parents, lexicographically sorted,
//                 capped at 2;
//   trunk x     = midpoint of the two parent card centers, or the lone
//                 parent's card center;
//   one trunk per parents-set.
// Every offset below mirrors exactly that rule. A multi-partner blood
// card therefore has SEVERAL trunks and only one dof, so it cannot
// satisfy all of them — we place it at the child-count-weighted mean,
// which is the least-squares optimum, and surface the residual rather
// than pretending it is zero.
//
// Everything here is V5-ONLY. `placement-shared.ts` is not touched:
// it feeds the frozen V4 engine and every golden snapshot.
// ─────────────────────────────────────────────────────────────────────

// Unit x is always snapped to the half-slot grid. Rationale: a unit's
// exact target is the midpoint of two child root-centers, and the
// midpoint of two 130-grid values lands on the 65 grid half the time.
// Off-grid cards break edge-routing's trunk/drop arithmetic and the
// suite's grid guard, so we accept a bounded 0-or-65 px residual
// instead — the same trade snapRow makes for ancestor rows
// (placement-v5.ts:559).
const SNAP_GRID = HALF_CARD; // 130

/**
 * Observation-only instrumentation for a `placeV5` run. Every field
 * counts a residual class the V5.1 design knowingly leaves behind, so
 * that real-data leftovers are VISIBLE instead of silent. Passing a
 * diag object never changes placement.
 */
export interface V5PlacementDiag {
  /**
   * Ids placed by the Step-7 `placeSpouses` fallback. After M1–M3 the
   * only legitimate members are ancestor-gen spouses that failed
   * buildRow's own-gen filter. Expect `[]` on well-formed data.
   */
  fallbackSpouseIds: string[];
  /**
   * Step 7's collateral damage: it shifts ALREADY-PLACED cards to open
   * a slot. A key-set diff cannot see that (the keys are unchanged),
   * so this records the x-value diff across the call — count of moved
   * cards, the largest move, and how many moved per row y.
   */
  fallbackShifts: { count: number; maxAbsDx: number; byRow: Map<number, number> };
  /**
   * Per ancestor-sibling that placed a cousin subtree: how far right
   * the collision dodge pushed that subtree past its centered position.
   * A dodged block CANNOT be centered (its parent is pinned in a
   * solved, snapped ancestor row), so a non-zero entry explains an
   * off-center family instead of leaving it a mystery. 0-entries are
   * included, which is what makes "every placer has an entry" a usable
   * coverage assertion.
   */
  cousinDodgePx: Map<string, number>;
  /**
   * Allowed people with NO lineage role. `classifyLineage` iterates a
   * roles snapshot taken before spouses are inserted
   * (lineage-roles.ts:97), so a person reachable only as the partner of
   * a married-in spouse gets no role at all and is dropped from the
   * layout entirely — not even `placeSpouses` sees them (it iterates
   * roles). Pre-existing V4-parity behavior, out of scope to fix here;
   * counted so it stops being invisible. On `mode: "everyone"` over a
   * multi-component graph this also counts people simply unrelated to
   * the focal.
   */
  unclassifiedAllowedIds: string[];
}

export function makeV5PlacementDiag(): V5PlacementDiag {
  return {
    fallbackSpouseIds: [],
    fallbackShifts: { count: 0, maxAbsDx: 0, byRow: new Map() },
    cousinDodgePx: new Map(),
    unclassifiedAllowedIds: [],
  };
}

/**
 * Placement context for the descendant recursion.
 *
 * TWO position maps, deliberately (they are not interchangeable):
 *   • `writePos` is where this pass writes — Step 1's scratch map that
 *     feeds the focal-to-x=0 translation, or M3's per-subtree `tmpPos`
 *     scaffold that gets translated wholesale afterwards.
 *   • `committedPos` is read-only already-final state — empty at Step 1,
 *     the global `positions` map during M3.
 * Placedness, spouse-absorption eligibility and parents-set grouping
 * all consult the UNION of the two (write map first). Collapsing them
 * into one map would either let M3 re-place an already-committed card
 * or blind it to the cards it must not collide with.
 *
 * `roles` is intentionally absent: everything role-derived that this
 * pass needs is precomputed into `spousesOf`, and re-deriving it here
 * would be a second source of truth for classification.
 */
export interface DescendantCtx {
  writePos: Map<string, { x: number; y: number }>;
  committedPos: Map<string, { x: number; y: number }>;
  visited: Set<string>;
  indexes: TreeIndexes;
  allowed: Set<string>;
  gen: Map<string, number>;
  spousesOf: Map<string, string[]>;
  /**
   * Ids written by this pass, in placement order. The recursion is
   * depth-first, so each call's own subtree is exactly the CONTIGUOUS
   * span from the length it saw on entry to the length on exit — which
   * is all the left-bound reclaim needs. Returning per-call arrays
   * instead would re-copy each subtree once per ancestor level, i.e.
   * O(n·depth) on a deep descendant chain, for no benefit.
   */
  placedOrder: string[];
  diag?: V5PlacementDiag;
}

/** A blood card plus its married-in spouses, laid out as one atom. */
export interface DescendantUnit {
  bloodId: string;
  /** Left→right; member k occupies slot k of the unit. */
  members: string[];
  width: number;
  /** px offset of the blood card's CENTER from the unit's left edge. */
  bloodOffset: number;
  /**
   * px offset from the unit's left edge of the trunk for the family
   * (blood × coParent). Mirrors edge-routing: midpoint of the two card
   * centers when the co-parent is a member of this unit, else the blood
   * card's own center.
   */
  trunkOffsetFor(coParentId: string | null): number;
}

interface UnitSubtreeRange extends SubtreeRange {
  /**
   * True when the call hit the cycle/already-placed guard and placed
   * nothing. Such a child is excluded from the parent's centering math
   * AND does not advance the sibling cursor — legacy teleported the
   * cursor to the far-away card's x (placement-shared.ts:35-42, :86)
   * and corrupted the parent midpoint through it.
   */
  degenerate: boolean;
}

interface ChildFamily {
  key: string;
  /** The other placed parent, or null for a single-parent family. */
  coParent: string | null;
  children: string[];
  firstIndex: number;
  trunkOffset: number;
}

// ── Small helpers over the union view ────────────────────────────────

function isPlaced(ctx: DescendantCtx, id: string): boolean {
  return ctx.writePos.has(id) || ctx.committedPos.has(id);
}

function posOf(
  ctx: DescendantCtx,
  id: string
): { x: number; y: number } | undefined {
  return ctx.writePos.get(id) ?? ctx.committedPos.get(id);
}

// For an ABSOLUTE x. `Math.round` breaks ties toward +∞, which is what
// we want here: the result is translation-equivariant
// (snapToGrid(x + 130k) === snapToGrid(x) + 130k), so two identical
// subtrees packed at different leftX get identical internal geometry.
// Half-away-from-zero would break that.
function snapToGrid(x: number): number {
  return Math.round(x / SNAP_GRID) * SNAP_GRID;
}

// For a SIGNED translation delta. Here the tie must break away from
// zero, not toward +∞: a delta and its mirror image are negatives of
// each other, so `Math.round` would send BOTH of a mirrored pair the
// same way — a left-hand block leaning inward while its right-hand twin
// leans outward, i.e. a 130 px difference between two gaps that the
// data says are identical. Unforced left/right asymmetry is exactly the
// class of defect this layout work exists to remove, so the half-slot
// residual has to mirror with the tree.
function snapDeltaToGrid(dx: number): number {
  return Math.sign(dx) * Math.round(Math.abs(dx) / SNAP_GRID) * SNAP_GRID;
}

/**
 * Invert `spouse(of=X)` once for the whole run. Values sorted
 * chronologically (see marriage-order.ts) so unit member order puts
 * the earliest-married spouse leftmost; date-free entries degenerate
 * to the same ascending-id order the legacy `placeSpouses` alphabetical
 * pass produced.
 */
export function buildSpousesByOf(
  roles: Map<string, LineageRole>,
  allowed: Set<string>,
  indexes: TreeIndexes
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [id, role] of roles) {
    if (role.kind !== "spouse") continue;
    if (!allowed.has(id)) continue;
    const arr = out.get(role.of);
    if (arr) arr.push(id);
    else out.set(role.of, [id]);
  }
  for (const [bloodId, arr] of out) {
    arr.sort((a, b) => compareSpousesChronological(bloodId, a, b, indexes));
  }
  return out;
}

/**
 * Form a unit WITHOUT recursing into children. Shared by M1 (descendant
 * subtrees), M2 (focal-gen siblings) and M3 (cousin subtrees): M2 needs
 * every sibling's width BEFORE it can run its right-to-left walk, and
 * it must not pull nieces/nephews out of the Step-6 cousin pass, so
 * unit formation and child recursion have to be separable.
 *
 * MEMBER ORDER `[s2, s3, …, sk, blood, s1]` with `spousesOf` sorted
 * chronologically descending (marriage-order.ts) reproduces the shape
 * legacy `placeSpouses` converged on for date-free data (it sorted
 * spouses alphabetically, placement-shared.ts:445, first one on the
 * RIGHT, each later one inserted LEFT, :476-486, pushing earlier left
 * spouses further out) while additionally putting the earliest-married
 * spouse leftmost when dates are known.
 *
 * Known deliberate divergence: legacy's side choice keys on
 * `partnersOf` filtered to placed partners at the same y at ANY
 * distance (:473-475), so a blood card with an already-placed
 * INTERMARRIED partner to its right would send the first role-spouse
 * left instead. We always use the fixed order above. No fixture or
 * golden constrains that corner, and a stable order is worth more than
 * bug-compatibility with an insertion pass we are deleting.
 *
 * Absorption is one level only. Spouse-of-spouse chains never get here:
 * they are dropped at classification time (see
 * `V5PlacementDiag.unclassifiedAllowedIds`).
 */
export function formUnit(
  bloodId: string,
  ctx: DescendantCtx
): DescendantUnit {
  const spouses = (ctx.spousesOf.get(bloodId) ?? []).filter(
    // s !== bloodId: corrupt data can record someone as their own
    // partner. Left in, the id would occupy two slots of `members` and
    // the reclaim would shift it twice.
    (s) =>
      s !== bloodId &&
      ctx.allowed.has(s) &&
      !isPlaced(ctx, s) &&
      !ctx.visited.has(s)
  );
  const k = spouses.length;
  const members =
    k === 0 ? [bloodId] : [...spouses.slice(1), bloodId, spouses[0]];

  const slotCenter = (i: number) => i * SLOT.SLOT_W + HALF_CARD;
  const indexOfMember = new Map<string, number>();
  for (let i = 0; i < members.length; i++) indexOfMember.set(members[i], i);

  const bloodIndex = indexOfMember.get(bloodId)!;
  const bloodOffset = slotCenter(bloodIndex);

  return {
    bloodId,
    members,
    width: members.length * SLOT.SLOT_W,
    bloodOffset,
    trunkOffsetFor(coParentId: string | null): number {
      if (coParentId === null) return bloodOffset;
      const ci = indexOfMember.get(coParentId);
      // Co-parent outside the unit (unplaced, or intermarriage where
      // they were placed by another unit): fall back to the blood card
      // center. For an UNPLACED co-parent that is exactly right —
      // edge-routing draws a single-parent trunk there
      // (edge-routing.ts:300-303). For a co-parent placed elsewhere it
      // is an explicit heuristic: the real trunk is a cross-unit
      // midpoint that no single unit's one dof can center against.
      if (ci === undefined) return bloodOffset;
      return (bloodOffset + slotCenter(ci)) / 2;
    },
  };
}

/** Write a formed unit's members at `leftX`, row `y`. */
export function writeUnit(
  unit: DescendantUnit,
  leftX: number,
  y: number,
  target: Map<string, { x: number; y: number }>
): void {
  for (let i = 0; i < unit.members.length; i++) {
    target.set(unit.members[i], { x: leftX + i * SLOT.SLOT_W, y });
  }
}

/**
 * Group a blood person's children into families by parents-set, exactly
 * as edge-routing will when it draws the trunks (edge-routing.ts:259-269).
 *
 * `inUnit` are the members of the blood person's own (about-to-be-placed)
 * unit; every other parent counts only if it is already placed. Grouping
 * runs BEFORE any child recursion — trunk offsets are positional, so
 * they need no placement to compute, and doing it up front means the
 * strip order is decided once.
 *
 * KNOWN ACCEPTED RESIDUAL: a co-parent that gets placed LATER (deeper
 * in the recursion, or at Step 6) is invisible here, so this groups the
 * child as single-parent while edge-routing later renders a two-parent
 * trunk. That family ends up off-center. It needs intermarriage or a
 * cousin↔descendant link to happen, no diag counter can see it, and it
 * is measured by the Tier-2 `parentMisalignment` numbers.
 */
function groupChildrenByFamily(
  bloodId: string,
  children: string[],
  inUnit: Set<string>,
  trunkOffsetOf: (coParent: string | null) => number,
  ctx: DescendantCtx
): ChildFamily[] {
  const groups = new Map<string, ChildFamily>();
  for (let i = 0; i < children.length; i++) {
    const cid = children[i];
    const parentsAll = (ctx.indexes.parentsOf.get(cid) ?? []).filter(
      (p) => inUnit.has(p) || isPlaced(ctx, p)
    );
    const parents =
      parentsAll.length > 2
        ? parentsAll.slice().sort().slice(0, 2)
        : parentsAll.slice().sort();
    const key = parents.join("|");

    let group = groups.get(key);
    if (!group) {
      // The co-parent is whichever member of the rendered parents-set
      // is not the blood card. When the >2-parent cap slices the blood
      // card itself out (data error: a child with 3+ placed parents),
      // no offset in this unit can match the rendered trunk — fall back
      // to the blood card center via coParent = null.
      let coParent: string | null = null;
      if (parents.includes(bloodId)) {
        coParent = parents.find((p) => p !== bloodId) ?? null;
      }
      group = {
        key,
        coParent,
        children: [],
        firstIndex: i,
        trunkOffset: trunkOffsetOf(coParent),
      };
      groups.set(key, group);
    }
    group.children.push(cid);
  }

  // Order groups by (trunkOffset, firstChildIndex) — an explicit total
  // order, never Map/sort incidental stability. With the member order
  // above this yields [s2-kids, …, sk-kids, blood-only-kids, s1-kids],
  // i.e. the same left-to-right order as the parents' own cards, so no
  // drop line ever has to cross a foreign family's trunk.
  return Array.from(groups.values()).sort(
    (a, b) => a.trunkOffset - b.trunkOffset || a.firstIndex - b.firstIndex
  );
}

/**
 * Place a descendant and their whole subtree, spouse-aware.
 *
 * V5-only replacement for `placeDescendantOf` (placement-shared.ts:24).
 * Returns the subtree's [left, right] bounds with the UNIT's extent
 * folded in, so flush sibling packing stays overlap-free even when a
 * couple is wider than its children.
 */
export function placeDescendantUnitV5(
  personId: string,
  leftX: number,
  ctx: DescendantCtx
): UnitSubtreeRange {
  // Cycle / already-placed guard. Mirrors placement-shared.ts:33-43 in
  // what it detects, but reports `degenerate` so the CALLER can exclude
  // it from centering math and from the cursor, rather than silently
  // teleporting the sibling strip to a far-away card.
  //
  // `isPlaced` is what makes the already-placed branch reachable in
  // Step 6: `placeCousinSubtreesV5` gives each ancestor-sibling a FRESH
  // `visited` set, so without it a person committed by Steps 1–5 and
  // reached again at depth ≥ 2 from a cousin subtree gets placed a
  // second time and overwritten. That relocation is silent — it creates
  // no overlap (the multiset stays exact) and no diag entry — and it
  // strands the victim's absorbed spouse, since `formUnit` correctly
  // refuses to re-absorb an already-placed card: the blood card walks
  // off and its partner stays put, splitting the couple.
  if (
    ctx.visited.has(personId) ||
    isPlaced(ctx, personId) ||
    !ctx.allowed.has(personId)
  ) {
    const p = posOf(ctx, personId);
    if (p) {
      return {
        left: p.x,
        right: p.x + SLOT.SLOT_W,
        rootCenter: p.x + HALF_CARD,
        degenerate: true,
      };
    }
    return {
      left: leftX,
      right: leftX,
      rootCenter: leftX,
      degenerate: true,
    };
  }
  ctx.visited.add(personId);
  // Everything appended from here on belongs to THIS subtree.
  const spanStart = ctx.placedOrder.length;

  // ── 1. Form the unit ──────────────────────────────────────────────
  const unit = formUnit(personId, ctx);
  // Spouses are absorbed REGARDLESS of their gen and placed at the
  // blood card's row y — the same y-semantics legacy placeSpouses used
  // (placement-shared.ts:468, :519-522). buildRow's own-gen filter
  // (placement-v5.ts:242-243) is a row-solver constraint that does not
  // apply here; mirroring it would push cross-gen marriages back into
  // the shift-a-solved-row bug this whole module exists to remove.
  const personY = (ctx.gen.get(personId) ?? 0) * SLOT.ROW_H;
  for (const m of unit.members) ctx.visited.add(m);

  // ── 2. Children, grouped by parents-set, then packed flush ────────
  const children = (ctx.indexes.childrenOf.get(personId) ?? []).filter(
    (c) => ctx.allowed.has(c) && !ctx.visited.has(c)
  );
  const inUnit = new Set(unit.members);
  const families = groupChildrenByFamily(
    personId,
    children,
    inUnit,
    (co) => unit.trunkOffsetFor(co),
    ctx
  );

  let cursor = leftX;
  let stripRight = leftX;
  // Per family: the center its children actually landed on, and how
  // many children voted for it.
  const votes: Array<{ trunkOffset: number; target: number; weight: number }> =
    [];

  for (const family of families) {
    let firstCenter = 0;
    let lastCenter = 0;
    let votable = 0;
    for (const cid of family.children) {
      const range = placeDescendantUnitV5(cid, cursor, ctx);
      if (range.degenerate) continue;
      if (votable === 0) firstCenter = range.rootCenter;
      lastCenter = range.rootCenter;
      votable++;
      cursor = range.right + SLOT.SIB_GAP;
      if (range.right > stripRight) stripRight = range.right;
    }
    if (votable > 0) {
      votes.push({
        trunkOffset: family.trunkOffset,
        target: (firstCenter + lastCenter) / 2,
        weight: votable,
      });
    }
  }

  // ── 3. Solve the unit's single degree of freedom ──────────────────
  let unitLeft: number;
  if (votes.length === 0) {
    // No children, or none of them votable: leaf semantics — sit at
    // leftX (mirrors placement-shared.ts:52-59). leftX is already on
    // the grid, and this forecloses a weightedMean-of-nothing NaN.
    unitLeft = leftX;
  } else {
    let num = 0;
    let den = 0;
    for (const v of votes) {
      num += (v.target - v.trunkOffset) * v.weight;
      den += v.weight;
    }
    unitLeft = snapToGrid(num / den);
  }

  writeUnit(unit, unitLeft, personY, ctx.writePos);
  for (const m of unit.members) ctx.placedOrder.push(m);

  // ── 4. Left-bound reclaim ─────────────────────────────────────────
  // Exact centering can put the unit's left edge LEFT of leftX whenever
  // the unit is wider than its child strip — which is the dominant
  // Case A shape (a couple with one child), not an exotic one. Legacy
  // could never hit it (a single card is never wider than a ≥1-child
  // strip), and folding the unit extent into the returned range only
  // protects the NEXT sibling, not the one already placed to our left.
  //
  // Translate the whole just-placed subtree right by the deficit: the
  // R-T subtree-shift move, done eagerly. Internal parent-over-children
  // centering is translation-invariant so the centering invariant
  // survives, and both quantities are on the 130 grid so the deficit is
  // too. Fires only when the unit overhangs, so the cost is paid only
  // where it buys correctness.
  const deficit = leftX - unitLeft;
  if (deficit > 0) {
    for (let i = spanStart; i < ctx.placedOrder.length; i++) {
      const id = ctx.placedOrder[i];
      const p = ctx.writePos.get(id);
      if (!p) continue;
      ctx.writePos.set(id, { x: p.x + deficit, y: p.y });
    }
    unitLeft += deficit;
    stripRight += deficit;
  }

  // ── 5. Report the subtree's extent ────────────────────────────────
  // `right` covers the unit even when it overhangs its children; the
  // resulting inter-strip gap is FORCED by the couple's width, not dead
  // space. `rootCenter` stays the blood card's center so upstream drop
  // semantics are unchanged.
  const unitRight = unitLeft + unit.width;
  return {
    left: Math.min(leftX, unitLeft),
    right: Math.max(stripRight, unitRight),
    rootCenter: unitLeft + unit.bloodOffset,
    degenerate: false,
  };
}

/**
 * M3 — place the cousin subtrees hanging off each ancestor-sibling.
 *
 * V5-only replacement for `placeCousinSubtrees` (placement-shared.ts:231).
 * The collision machinery is copied VERBATIM from that function's V5
 * (`trueOverlap`) branch — the sorted-x multiset, `clearPosition`, the
 * stale-entry removal, the right-only dodge fixpoint and the
 * re-insertion — with V4's quadratic branch and the opts flag dropped.
 * Two things change:
 *
 *   1. Subtrees recurse through `placeDescendantUnitV5`, so a cousin's
 *      spouse enters the scratch contour instead of being inserted into
 *      a SOLVED, SNAPPED ancestor row by Step 7. That is the whole
 *      cross-canvas-bus mechanism: a great-uncle's cousin children's
 *      spouses hit placeSpouses' shift loop (:509-518), which moves
 *      every card on one side of that row — PAV-solved ancestors
 *      included.
 *   2. The anchor is the PARENTS-SET TRUNK, not the ancestor-sibling's
 *      card center. Legacy anchored on `personCenter`
 *      (placement-shared.ts:370) while `buildRow` had already absorbed
 *      the uncle's spouse to his right (placement-v5.ts:291-293),
 *      making the real couple midpoint `uncleCenter + 130` — a
 *      systematic 130 px bus offset on every married uncle.
 */
export function placeCousinSubtreesV5(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>,
  spousesOf: Map<string, string[]>,
  diag?: V5PlacementDiag
): void {
  // Sorted occupied xs per row, kept as an EXACT multiset of the
  // current positions: entries are removed when a card is about to move
  // and re-inserted at its new x, so a stale entry can never block (or
  // phantom-block) a later subtree.
  const xsByY = new Map<number, number[]>();
  for (const [, p] of positions) {
    const arr = xsByY.get(p.y);
    if (arr) arr.push(p.x);
    else xsByY.set(p.y, [p.x]);
  }
  for (const arr of xsByY.values()) arr.sort((a, b) => a - b);

  const CLEAR = SLOT.SLOT_W + SLOT.SIB_GAP;

  // Minimal clear x ≥ targetX for a card at row `y`: targetX itself
  // when free, else the first slot after the packed run containing the
  // binding intruder.
  //
  // Walking the whole run in one step bounds the number of ROUNDS of
  // the dodge loop below — without it each round would advance past a
  // single card. It does NOT make the pass linear: the walk itself is
  // O(row length), as are the splices in insertSorted/removeSorted, so
  // the whole Step-6 scan is O(cousin cards × row length). On a wide
  // pedigree, row length grows with n, so this is quadratic — measured
  // at a clean ×4 per doubling (12.4k persons ≈ 4.4M walk steps,
  // ~100 ms end-to-end; ~50k persons ≈ 69M steps). Fine at real HZB
  // scale, and left verbatim on purpose: this machinery is shared
  // line-for-line with the frozen V4 engine's golden output.
  function clearPosition(y: number, targetX: number): number {
    const arr = xsByY.get(y);
    if (!arr || arr.length === 0) return targetX;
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

  for (const [id, role] of roles) {
    if (role.kind !== "ancestor-sibling") continue;
    if (!positions.has(id)) continue;
    const personPos = positions.get(id)!;
    const children = (indexes.childrenOf.get(id) ?? []).filter(
      (c) => allowed.has(c) && !positions.has(c)
    );
    if (children.length === 0) continue;

    // Scratch contour: place the subtree from x=0, then translate. The
    // ancestor-sibling's own x is fixed (the ancestor row solved and
    // snapped it), so the subtree moves, never the parent.
    const tmpPos = new Map<string, { x: number; y: number }>();
    const ctx: DescendantCtx = {
      writePos: tmpPos,
      committedPos: positions,
      visited: new Set<string>(),
      indexes,
      allowed,
      gen,
      spousesOf,
      placedOrder: [],
      diag,
    };

    // The ancestor-sibling and any spouse of theirs are ALREADY placed
    // (buildRow absorbed them at Step 3 for ancestor rows, M2's units
    // at Step 2 for the focal row), so the parents-set filter here is
    // plain "is placed" — identical to what edge-routing will apply.
    const anchorFor = (coParent: string | null): number => {
      const bloodCenter = personPos.x + HALF_CARD;
      if (coParent === null) return bloodCenter;
      const cp = positions.get(coParent);
      if (!cp) return bloodCenter;
      return (bloodCenter + cp.x + HALF_CARD) / 2;
    };
    // Here `trunkOffset` carries the family's ABSOLUTE trunk x (the
    // parent is already placed, so there is no unit-relative frame to
    // express it in). Ordering groups by it still means "child strips
    // appear in the same left-to-right order as the parents' cards".
    const families = groupChildrenByFamily(
      id,
      children,
      new Set([id]),
      anchorFor,
      ctx
    );

    let cursor = 0;
    const votes: Array<{ anchor: number; target: number; weight: number }> = [];
    for (const family of families) {
      let firstCenter = 0;
      let lastCenter = 0;
      let votable = 0;
      for (const cid of family.children) {
        const range = placeDescendantUnitV5(cid, cursor, ctx);
        if (range.degenerate) continue;
        if (votable === 0) firstCenter = range.rootCenter;
        lastCenter = range.rootCenter;
        votable++;
        cursor = range.right + SLOT.SIB_GAP;
      }
      if (votable > 0) {
        votes.push({
          anchor: family.trunkOffset,
          target: (firstCenter + lastCenter) / 2,
          weight: votable,
        });
      }
    }

    if (tmpPos.size === 0) continue;

    let dx = 0;
    if (votes.length > 0) {
      let num = 0;
      let den = 0;
      for (const v of votes) {
        num += (v.anchor - v.target) * v.weight;
        den += v.weight;
      }
      // Snap in EVERY path, including the dominant single-family one.
      // The anchor is on the 130 grid but `target` is a midpoint of
      // possibly mixed-parity root centers, so an unsnapped dx ≡ 65
      // (mod 130) is reachable — and it would take the whole committed
      // subtree off-grid precisely in the free-space case this fix
      // targets. (The dodge below happens to re-grid dx when it binds,
      // which is exactly why the bug would have been invisible.)
      dx = snapDeltaToGrid(num / den);
    }
    const centeredDx = dx;

    // Cards this subtree is about to move must not block it at their
    // STALE positions — drop them from the multiset now; they are
    // re-inserted at their new x below.
    for (const [cid] of tmpPos) {
      const old = positions.get(cid);
      if (old) removeSorted(old.y, old.x);
    }
    // Shift RIGHT only, and only past cards the subtree would actually
    // overlap. Each round either finds the layout free or jumps past at
    // least one existing card, so it terminates in at most O(row cards)
    // rounds (typically 0–1).
    for (;;) {
      let need = 0;
      for (const [, p] of tmpPos) {
        const n = clearPosition(p.y, p.x + dx) - (p.x + dx);
        if (n > need) need = n;
      }
      if (need === 0) break;
      dx += need;
    }

    if (diag) diag.cousinDodgePx.set(id, dx - centeredDx);

    for (const [cid, p] of tmpPos) {
      const x = roundPx(p.x + dx);
      const y = roundPx(p.y);
      positions.set(cid, { x, y });
      insertSorted(y, x);
    }
  }
}
