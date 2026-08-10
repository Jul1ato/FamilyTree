import type { TreeIndexes } from "../indexes";
import { SLOT, roundPx } from "./types";
import type { LineageRole } from "./types";
import { solveMinDisplacement } from "./pav";
import type { PavItem } from "./pav";
import {
  HALF_CARD,
  placeSpouses,
  partnersShareAPlacedChild,
  unionPlacedChildren,
  bboxCenter,
} from "./placement-shared";
import {
  buildSpousesByOf,
  formUnit,
  placeCousinSubtreesV5,
  placeDescendantUnitV5,
  writeUnit,
} from "./placement-descendants-v5";
import type {
  DescendantCtx,
  V5PlacementDiag,
} from "./placement-descendants-v5";
import { compareSpousesChronological } from "./marriage-order";

export type { V5PlacementDiag } from "./placement-descendants-v5";
export { makeV5PlacementDiag } from "./placement-descendants-v5";

// ─────────────────────────────────────────────────────────────────────
// V5 — PAV constraint-solver placement for ancestor rows.
//
// V4's dead end: ancestor rows were placed by a greedy left-to-right
// cursor with a hard "no gap past your left neighbor" cap
// (MAX_INTER_UNIT_GAP=0). The cap traded one bug for another: packing
// rows tight (fixing the 1.10 dead-space class) yanked parent couples
// far left of their children (long cross-canvas buses), and the
// shift-everyone cascade couldn't converge on asymmetric sibling
// counts (1.122, the skipped test). The two goals — "parents centered
// over children" and "no arbitrary dead space" — genuinely conflict
// under greedy placement; no cap value satisfies both.
//
// V5 solves each ancestor row as a 1D min-displacement problem:
// every row unit (couple / single / orphan sibling) has a soft target
// (its placed children's bbox center) and hard non-overlap constraints
// against its neighbors; we minimize Σ weight·(x−target)². With the
// unit order fixed this is weighted isotonic regression, solved
// exactly in O(n) by Pool-Adjacent-Violators (pav.ts). Conflicting
// neighbors fuse into flush blocks placed at their weighted mean —
// parents sit as close to over-their-children as geometrically
// possible, and every gap that remains is FORCED by centering, never
// arbitrary. An up/down sweep (Sugiyama-style coordinate assignment)
// then resolves cross-row dead space; the final sweep is always UP so
// the exported invariant — parents exactly centered when feasible —
// holds regardless of where iteration stopped.
//
// V5.1 extends the "spouses join their unit at formation time"
// insight from ancestor rows to EVERY row. Descendant subtrees, the
// focal row and cousin subtrees are now placed as units by
// placement-descendants-v5.ts instead of by the shared V4 passes, and
// `placeSpouses` is demoted from "the step that positions most
// spouses" to a diagnosed fallback (see Step 7). placement-shared.ts
// is deliberately untouched — it still feeds the frozen V4 engine and
// every golden snapshot.
// ─────────────────────────────────────────────────────────────────────

// Followers (units with no placed children — typically ancestor-
// siblings whose descendants are placed later as cousin subtrees, or
// filtered out) get a near-zero weight: they trail their anchor unit
// but can never drag a row off its real anchors. Subsumes the 1.19
// orphan fix.
const ORPHAN_WEIGHT = 1e-3;

// Sweep control. Coordinate-assignment sweeps converge in 2–3 cycles
// in practice; the cap guarantees termination on adversarial data.
// DOWN sweeps are damped 50% to prevent up/down oscillation; UP
// sweeps are exact so the final state satisfies exact-centering.
const MAX_CYCLES = 3;
const CONVERGENCE_EPS = 1; // px
const DOWN_DAMPING = 0.5;

// Final positions snap to the half-slot grid (130 px) so cards align
// across rows. The monotone left-to-right snap can move a unit at
// most HALF_CARD/2 px and can never create an overlap (see snapRow).
const SNAP_GRID = HALF_CARD; // 130

interface V5Unit {
  // All member ids left→right; member k occupies slot k of the unit.
  members: string[];
  // The ancestor / ancestor-sibling ids driving the unit (1 or 2).
  // Attached spouse(of=X) members widen the unit but never move its
  // reference point off the core.
  coreIds: string[];
  // px offset of the core reference point from the unit's LEFT edge:
  // couple → the boundary between the two core cards (trunk midpoint),
  // single → the core card's center.
  coreRefOffset: number;
  width: number;
  // No placed children at row-build time → follower.
  orphan: boolean;
  // For orphans: index (in the row's frozen order) of the unit they
  // trail, and the signed px offset from that anchor's center to this
  // unit's center when packed flush. -1 = no anchor (degenerate row).
  anchorIndex: number;
  anchorOffset: number;
  // Current solved center (float during sweeps; snapped at the end).
  center: number;
}

interface V5Row {
  g: number;
  y: number;
  units: V5Unit[]; // frozen order — sweeps only move centers
}

export function placeV5(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  focalId: string,
  diag?: V5PlacementDiag
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();

  if (!allowed.has(focalId)) return positions;

  if (diag) {
    for (const id of allowed) {
      if (!roles.has(id)) diag.unclassifiedAllowedIds.push(id);
    }
    diag.unclassifiedAllowedIds.sort();
  }

  // spouse(of=X) inverted once for the whole run — every unit
  // formation below reads it, and re-scanning `roles` per node would
  // be the one genuinely quadratic thing in this pass.
  const spousesOf = buildSpousesByOf(roles, allowed, indexes);
  // Shared by Steps 1 and 2. Step 6 deliberately does NOT get it — it
  // gives each ancestor-sibling subtree a fresh set, because those
  // subtrees are laid out on independent x=0 scaffolds. Double
  // absorption is prevented there by a different mechanism: `formUnit`
  // tests `isPlaced` against the committed positions, and
  // `buildSpousesByOf` maps each spouse to exactly one blood id.
  const visited = new Set<string>();

  // ── Step 1: focal's descendants as UNITS (V5.1), focal → x=0 ─────
  const tmpPositions = new Map<string, { x: number; y: number }>();
  placeDescendantUnitV5(focalId, 0, {
    writePos: tmpPositions,
    committedPos: positions, // empty here; the union view is a no-op
    visited,
    indexes,
    allowed,
    gen,
    spousesOf,
    placedOrder: [],
    diag,
  });

  const focalPos = tmpPositions.get(focalId);
  const focalDx = focalPos ? -focalPos.x : 0;
  for (const [id, p] of tmpPositions) {
    positions.set(id, { x: roundPx(p.x + focalDx), y: roundPx(p.y) });
  }

  // ── Step 2: focal-gen siblings as units (V5.1 + shared 1.20 fix) ──
  const focalGen = gen.get(focalId) ?? 0;
  placeFocalGenSiblingsV5(focalGen, gen, roles, {
    writePos: positions,
    committedPos: positions,
    visited,
    indexes,
    allowed,
    gen,
    spousesOf,
    placedOrder: [], // formUnit-only pass: no recursion, so no reclaim
    diag,
  });

  // ── Step 3: ancestor rows bottom-up — build frozen unit orders and
  // solve each row with PAV as we go (the initial UP pass).
  const maxAncestorGen = focalGen - 1;
  let minPlacedGen = maxAncestorGen;
  for (const [id, role] of roles) {
    if (role.kind === "ancestor" || role.kind === "ancestor-sibling") {
      const g = gen.get(id) ?? 0;
      if (g < minPlacedGen) minPlacedGen = g;
    }
  }

  const rows: V5Row[] = [];
  for (let g = maxAncestorGen; g >= minPlacedGen; g--) {
    const row = buildRow(g, indexes, allowed, gen, roles, positions);
    if (row.units.length === 0) continue;
    solveRowUp(row, indexes, positions);
    rows.push(row);
  }
  // rows[] is ordered bottom-up (focalGen-1 first). Keep both
  // directions handy for the sweeps.
  const rowsTopDown = rows.slice().reverse();

  // ── Step 4: up/down sweeps ────────────────────────────────────────
  // DOWN re-centers each ancestor row under the row above (pulling
  // subtrees together where nothing binds them apart — the 1.10
  // dead-space class); UP restores exact parent-over-children
  // centering. Iterate to a fixed point; the final sweep is always UP.
  for (let cycle = 0; cycle < MAX_CYCLES; cycle++) {
    const before = snapshotRowCenters(rows);

    // DOWN: topmost row keeps its position; every row below re-solves
    // against its parents.
    for (let i = 1; i < rowsTopDown.length; i++) {
      solveRowDown(rowsTopDown[i], indexes, positions);
    }
    // UP: bottom-up, exact.
    for (const row of rows) {
      solveRowUp(row, indexes, positions);
    }

    if (maxCenterDelta(rows, before) < CONVERGENCE_EPS) break;
  }

  // ── Step 5: snap ancestor rows to the half-slot grid ─────────────
  for (const row of rows) {
    snapRow(row, positions);
  }

  // ── Step 6: cousins as units (V5.1) ───────────────────────────────
  // Anchored once, under the ancestor-siblings' FINAL positions, so
  // cousin subtrees never lag a sweep. Only dodges cards the subtree
  // would actually hit — V4's right-of-row-max rule shoved cousins
  // across the canvas even when their spot was free — and anchors on
  // the real parents-set trunk rather than the blood card.
  placeCousinSubtreesV5(
    indexes,
    allowed,
    gen,
    roles,
    positions,
    spousesOf,
    diag
  );

  // ── Step 7: spouse FALLBACK (shared, V4 code) ─────────────────────
  // Steps 1, 2, 3 and 6 absorb every spouse of a focal / descendant /
  // focal-gen sibling / ancestor / cousin at unit-formation time, so on
  // well-formed data this is a no-op. What legitimately remains:
  // ancestor-gen spouses that failed buildRow's filters (:242-243) —
  // either an own-gen mismatch, which happens when the spouse sits in
  // their own bloodline chain or inherited a different partner's gen
  // (layering.ts:69-77 takes partnerGens[0]), or a partner who is not
  // an unplaced ancestor / ancestor-sibling of that row. A shifting
  // insertion is an acceptable last resort there.
  //
  // NOT part of this contract: spouse-of-spouse chains. They never
  // reach here — classifyLineage iterates a roles snapshot taken before
  // spouses are inserted (lineage-roles.ts:97), so they get no role at
  // all and placeSpouses, which iterates roles, cannot see them. Diag
  // counts them as `unclassifiedAllowedIds`.
  //
  // The diff around the call is observation-only, and needs both
  // halves: new keys are the spouses the fallback placed, while
  // x-value changes to PRE-EXISTING keys are the damage it did to
  // already-solved rows — invisible to a key-set diff.
  const beforeXs = diag
    ? new Map(Array.from(positions, ([id, p]) => [id, p.x]))
    : null;
  placeSpouses(indexes, allowed, roles, positions);
  if (diag && beforeXs) {
    for (const id of positions.keys()) {
      if (!beforeXs.has(id)) diag.fallbackSpouseIds.push(id);
    }
    diag.fallbackSpouseIds.sort();
    for (const [id, x0] of beforeXs) {
      const p = positions.get(id);
      if (!p) continue;
      const d = Math.abs(p.x - x0);
      if (d === 0) continue;
      diag.fallbackShifts.count++;
      if (d > diag.fallbackShifts.maxAbsDx) diag.fallbackShifts.maxAbsDx = d;
      diag.fallbackShifts.byRow.set(
        p.y,
        (diag.fallbackShifts.byRow.get(p.y) ?? 0) + 1
      );
    }
  }

  // Final integer rounding pass (defensive)
  for (const [id, p] of positions) {
    positions.set(id, { x: roundPx(p.x), y: roundPx(p.y) });
  }

  return positions;
}

// ── Step 2 — focal-gen siblings, spouse-aware ───────────────────────
// V5-only replacement for `placeFocalGenSiblings`
// (placement-shared.ts:117-178), reproduced loop-for-loop: same
// alphabetical sort, same ⌊N/2⌋-left / ⌈N/2⌉-right split BY UNIT COUNT,
// same reverse-iteration left walk and place-then-increment right walk,
// same whole-row anchors, same empty-row degenerate branch. Byte-
// identical output whenever no sibling has a spouse — which is every
// pre-V5.1 snapshot fixture.
//
// The one change: a sibling is a UNIT (blood + married-in spouses)
// rather than a bare card, so the cursor advances by the unit's width.
// That is what stops a left sibling's spouse insertion from shoving
// focal off its own children (the focal-row flavor of Case B).
//
// Units come from `formUnit`, which does NOT recurse: the left walk
// needs every width BEFORE it places anything, and siblings' children
// are `cousin`-role people that Step 6 owns — pulling them in here
// would silently move subtree ownership between passes.
// `positions` is not a parameter: this writes to `ctx.writePos`, and
// taking the map twice would let the two silently diverge — reading
// state from one while writing to the other.
function placeFocalGenSiblingsV5(
  focalGen: number,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  ctx: DescendantCtx
): void {
  const positions = ctx.writePos;
  const y = focalGen * SLOT.ROW_H;
  const idsToPlace: string[] = [];
  for (const [id, role] of roles) {
    if (positions.has(id)) continue;
    if (role.kind !== "ancestor-sibling") continue;
    if ((gen.get(id) ?? 0) !== focalGen) continue;
    idsToPlace.push(id);
  }
  if (idsToPlace.length === 0) return;

  // Row anchors are read ONCE, from all cards at exactly this y, before
  // anything is placed — same as the shared version.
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
    // No focal-row anchor — degenerate case. Anchor the first unit at 0
    // and stack outward.
    let cursor = 0;
    for (const id of sortedIds) {
      const unit = formUnit(id, ctx);
      writeUnit(unit, cursor, y, positions);
      for (const m of unit.members) ctx.visited.add(m);
      cursor += unit.width + SLOT.SIB_GAP;
    }
  } else {
    const leftAnchor = existing[0].x;
    const rightAnchor = existing[existing.length - 1].x + SLOT.SLOT_W;

    // Left-side siblings: place leftward, in REVERSE alphabetical order
    // so the alphabetically-first sibling ends furthest left. Decrement
    // by THIS unit's width, then place — with variable widths the order
    // of those two operations is the whole correctness of the walk.
    let cursor = leftAnchor;
    for (let i = leftSibs.length - 1; i >= 0; i--) {
      const unit = formUnit(leftSibs[i], ctx);
      cursor -= unit.width + SLOT.SIB_GAP;
      writeUnit(unit, cursor, y, positions);
      for (const m of unit.members) ctx.visited.add(m);
    }

    // Right-side siblings: place rightward, in alphabetical order.
    cursor = rightAnchor + SLOT.SIB_GAP;
    for (const id of rightSibs) {
      const unit = formUnit(id, ctx);
      writeUnit(unit, cursor, y, positions);
      for (const m of unit.members) ctx.visited.add(m);
      cursor += unit.width + SLOT.SIB_GAP;
    }
  }
}

// ── Row construction ────────────────────────────────────────────────
// Builds the row's units and their FROZEN left-to-right order:
// with-children units sorted by initial desired center, orphans
// inserted adjacent to their `via` anchor (left-side → immediately
// left, right-side → immediately right, stacking outward sorted by
// id). The order never changes across sweeps — re-deriving it from
// current positions could flip neighbors and oscillate.
function buildRow(
  g: number,
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  roles: Map<string, LineageRole>,
  positions: Map<string, { x: number; y: number }>
): V5Row {
  const y = g * SLOT.ROW_H;

  // Known limit (adversarial data only): the row solver ignores cards
  // that earlier passes already placed at this y. On well-formed data
  // none exist — descendants live at positive gens. A parent-child
  // CYCLE through the focal can park a descendant card at an ancestor
  // row, and the PAV units may then land on top of it; the pipeline's
  // resolveCollisions pass (index.ts) sweeps those apart, which is the
  // designed safety net for corrupt-data shapes (same reliance as the
  // `cycle` fixture).
  const idsInGen: string[] = [];
  for (const [id, role] of roles) {
    if (positions.has(id)) continue;
    if ((gen.get(id) ?? 0) !== g) continue;
    if (role.kind !== "ancestor" && role.kind !== "ancestor-sibling")
      continue;
    idsInGen.push(id);
  }

  const inGenSet = new Set(idsInGen);
  const consumed = new Set<string>();

  // Spouses that belong to this row: spouse(of=X) where X is a core
  // member here. Collected up front so unit formation can absorb them.
  const spousesOf = new Map<string, string[]>();
  for (const [id, role] of roles) {
    if (role.kind !== "spouse") continue;
    if (positions.has(id)) continue;
    if (!allowed.has(id)) continue;
    if ((gen.get(id) ?? 0) !== g) continue;
    if (!inGenSet.has(role.of)) continue;
    const arr = spousesOf.get(role.of);
    if (arr) arr.push(id);
    else spousesOf.set(role.of, [id]);
  }
  for (const [bloodId, arr] of spousesOf) {
    arr.sort((a, b) => compareSpousesChronological(bloodId, a, b, indexes));
  }

  function takeSpouses(coreId: string): string[] {
    const arr = (spousesOf.get(coreId) ?? []).filter(
      (s) => !consumed.has(s)
    );
    for (const s of arr) consumed.add(s);
    return arr;
  }

  // Couples order side-aware: the left-side parent goes on the left,
  // so maternal/paternal sibling groups never interleave. (V4 sorted
  // couple ids lexicographically, which could put the right-side
  // parent on the left and made 1.122's centering targets infeasible:
  // the left-side aunt then sat beyond the RIGHT-side parent, welding
  // the two grandparent bboxes together.) Ties fall back to id order.
  function sideRank(id: string): number {
    const r = roles.get(id);
    if (r && (r.kind === "ancestor" || r.kind === "ancestor-sibling")) {
      return r.side === "left" ? 0 : 2;
    }
    return 1;
  }

  function coupleOrder(a: string, b: string): [string, string] {
    const ra = sideRank(a);
    const rb = sideRank(b);
    if (ra !== rb) return ra < rb ? [a, b] : [b, a];
    return a < b ? [a, b] : [b, a];
  }

  function makeUnit(coreIds: string[]): V5Unit {
    // Spouses of the left core member stack leftward (earliest-married
    // furthest left, per marriage-order.ts; date-free ties fall back to
    // ascending id), spouses of the right/single member stack rightward.
    let members: string[];
    let coreRefOffset: number;
    if (coreIds.length === 2) {
      const leftSp = takeSpouses(coreIds[0]);
      const rightSp = takeSpouses(coreIds[1]);
      members = [...leftSp, coreIds[0], coreIds[1], ...rightSp];
      coreRefOffset = (leftSp.length + 1) * SLOT.SLOT_W;
    } else {
      // Single core with married-in spouses. The order must match
      // `formUnit` in placement-descendants-v5.ts: [s2…sk, core, s1].
      //
      // It used to be [core, ...allSpouses], which breaks an ORDINARY
      // second marriage — not adversarial data. If the core has a
      // childless spouse sorting before the one they actually
      // co-parent with, the childless one is wedged between them: the
      // real couple ends up 520 px apart, violating couple atomicity,
      // and the co-parent's trunk is drawn from a card two slots away.
      // (V4 got this right by accident — it inserts spouses last, on
      // the side opposite an existing partner.) With this order both
      // spouses of a k=2 core sit adjacent to it, as they should.
      const sp = takeSpouses(coreIds[0]);
      members =
        sp.length === 0
          ? [coreIds[0]]
          : [...sp.slice(1), coreIds[0], sp[0]];
      coreRefOffset =
        Math.max(sp.length - 1, 0) * SLOT.SLOT_W + HALF_CARD;
    }
    return {
      members,
      coreIds,
      coreRefOffset,
      width: members.length * SLOT.SLOT_W,
      orphan: unionPlacedChildren(members, indexes, positions).length === 0,
      anchorIndex: -1,
      anchorOffset: 0,
      center: 0,
    };
  }

  const withChildren: V5Unit[] = [];
  const orphans: V5Unit[] = [];

  const sorted = idsInGen.slice().sort();
  for (const id of sorted) {
    if (consumed.has(id)) continue;
    // Couple formation: a partner in this gen sharing a placed child
    // (identical rule to V4).
    let partner: string | undefined;
    const partners = (indexes.partnersOf.get(id) ?? []).filter(
      (p) =>
        // p !== id: corrupt data can record someone as their own
        // partner. Without this the "couple" is [id, id], makeUnit
        // emits the same id in two slots, and writeRow's second write
        // overwrites the first — leaving a permanent empty slot in the
        // row and pushing the real spouse an extra 260 px out.
        p !== id &&
        inGenSet.has(p) &&
        !consumed.has(p) &&
        allowed.has(p) &&
        partnersShareAPlacedChild(id, p, indexes, positions)
    );
    if (partners.length > 0) partner = partners.sort()[0];

    if (partner !== undefined) {
      const ids = coupleOrder(id, partner);
      consumed.add(ids[0]);
      consumed.add(ids[1]);
      withChildren.push(makeUnit([ids[0], ids[1]]));
    } else {
      consumed.add(id);
      const unit = makeUnit([id]);
      if (unit.orphan) orphans.push(unit);
      else withChildren.push(unit);
    }
  }

  // Initial desired centers drive the frozen order.
  const desiredOf = new Map<V5Unit, number>();
  for (const u of withChildren) {
    desiredOf.set(u, upDesiredCenter(u, indexes, positions));
  }
  withChildren.sort(
    (a, b) =>
      desiredOf.get(a)! - desiredOf.get(b)! ||
      (a.coreIds[0] < b.coreIds[0] ? -1 : 1)
  );

  // Orphans attach next to the unit containing their via-ancestor's
  // main-line child (their sibling on the spine). Fall back to the row
  // edge by side when the anchor isn't in this row (V4's behavior).
  const leftGroups = new Map<V5Unit, V5Unit[]>();
  const rightGroups = new Map<V5Unit, V5Unit[]>();
  const leftEdge: V5Unit[] = [];
  const rightEdge: V5Unit[] = [];
  // The true anchor unit per grouped orphan. anchorIndex resolution
  // MUST use this, not a nearest-non-orphan scan: in a stack of
  // orphans between two families, the members farthest from their
  // via-sibling are NEARER to the neighboring (unrelated) unit, and a
  // proximity scan glues them to the wrong family.
  const anchorUnitOf = new Map<V5Unit, V5Unit>();

  orphans.sort((a, b) => (a.coreIds[0] < b.coreIds[0] ? -1 : 1));
  for (const o of orphans) {
    const role = roles.get(o.coreIds[0]);
    const side =
      role && role.kind === "ancestor-sibling" ? role.side : "right";
    let anchor: V5Unit | undefined;
    if (role && role.kind === "ancestor-sibling") {
      const mainline = (indexes.childrenOf.get(role.via) ?? []).find((c) => {
        const r = roles.get(c);
        return r !== undefined && r.kind === "ancestor";
      });
      if (mainline !== undefined) {
        anchor = withChildren.find((u) => u.coreIds.includes(mainline));
      }
    }
    if (anchor !== undefined) {
      anchorUnitOf.set(o, anchor);
      const groups = side === "left" ? leftGroups : rightGroups;
      const arr = groups.get(anchor);
      if (arr) arr.push(o);
      else groups.set(anchor, [o]);
    } else {
      if (side === "left") leftEdge.push(o);
      else rightEdge.push(o);
    }
  }

  const order: V5Unit[] = [...leftEdge];
  for (const u of withChildren) {
    for (const o of leftGroups.get(u) ?? []) order.push(o);
    order.push(u);
    for (const o of rightGroups.get(u) ?? []) order.push(o);
  }
  order.push(...rightEdge);

  // Resolve orphan anchors to indices in the frozen order, plus the
  // flush-packed center-to-center offset toward that anchor. Grouped
  // orphans use their recorded via-anchor; only edge-fallback orphans
  // (no anchor in this row) trail the nearest with-children unit.
  const nearestNonOrphan = (i: number): number => {
    // Prefer the direction of the row interior (right for left-edge
    // stacks, left for right-edge).
    for (let d = 1; d < order.length; d++) {
      const r = i + d;
      const l = i - d;
      if (r < order.length && !order[r].orphan) return r;
      if (l >= 0 && !order[l].orphan) return l;
    }
    return -1;
  };
  for (let i = 0; i < order.length; i++) {
    const u = order[i];
    if (!u.orphan) continue;
    const au = anchorUnitOf.get(u);
    const ai = au !== undefined ? order.indexOf(au) : nearestNonOrphan(i);
    u.anchorIndex = ai;
    if (ai === -1) continue;
    let off = (u.width + order[ai].width) / 2;
    const lo = Math.min(i, ai);
    const hi = Math.max(i, ai);
    for (let j = lo + 1; j < hi; j++) off += order[j].width;
    u.anchorOffset = i < ai ? -off : off;
  }

  return { g, y, units: order };
}

// Desired center of a with-children unit in an UP pass: the unit's
// core reference point (couple midpoint / single center) sits on the
// placed children's bbox center.
function upDesiredCenter(
  u: V5Unit,
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): number {
  const kids = unionPlacedChildren(u.members, indexes, positions);
  const coreDesired = bboxCenter(kids, positions);
  return coreDesired - u.coreRefOffset + u.width / 2;
}

function solveRowUp(
  row: V5Row,
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): void {
  const items: PavItem[] = [];
  const desired: number[] = new Array(row.units.length);

  // With-children desireds first — orphan desireds reference them.
  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    if (!u.orphan) desired[i] = upDesiredCenter(u, indexes, positions);
  }
  let orphanFallbackCursor = 0;
  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    if (!u.orphan) continue;
    if (u.anchorIndex >= 0) {
      desired[i] = desired[u.anchorIndex] + u.anchorOffset;
    } else {
      // All-orphan row (degenerate) — stack from x=0, V4-style.
      desired[i] = orphanFallbackCursor + u.width / 2;
      orphanFallbackCursor += u.width;
    }
  }

  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    items.push({
      desired: desired[i],
      weight: u.orphan
        ? ORPHAN_WEIGHT
        : Math.max(
            1,
            unionPlacedChildren(u.members, indexes, positions).length
          ),
      minGapBefore:
        i === 0 ? 0 : (row.units[i - 1].width + u.width) / 2 + SLOT.SIB_GAP,
    });
  }

  const centers = solveMinDisplacement(items);
  writeRow(row, centers, positions);
}

// DOWN pass: each unit re-centers under its members' placed parents.
// A member m at slot k wants its card center at the midpoint of its
// placed parents' card centers; solving for the unit center gives one
// vote per member. Units with no placed parents follow (ε weight).
function solveRowDown(
  row: V5Row,
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): void {
  const items: PavItem[] = [];
  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    let sum = 0;
    let votes = 0;
    for (let k = 0; k < u.members.length; k++) {
      const parents = (indexes.parentsOf.get(u.members[k]) ?? [])
        .filter((p) => positions.has(p))
        .sort()
        .slice(0, 2);
      if (parents.length === 0) continue;
      let ref = 0;
      for (const p of parents) ref += positions.get(p)!.x + HALF_CARD;
      ref /= parents.length;
      sum += ref + u.width / 2 - (k * SLOT.SLOT_W + HALF_CARD);
      votes++;
    }
    items.push({
      desired: votes > 0 ? sum / votes : u.center,
      weight: votes > 0 ? votes : ORPHAN_WEIGHT,
      minGapBefore:
        i === 0 ? 0 : (row.units[i - 1].width + u.width) / 2 + SLOT.SIB_GAP,
    });
  }

  const solved = solveMinDisplacement(items);
  // Damped: halfway between the current (feasible) and solved
  // (feasible) configurations — convex, so still feasible.
  const centers = solved.map(
    (c, i) => row.units[i].center + (c - row.units[i].center) * DOWN_DAMPING
  );
  writeRow(row, centers, positions);
}

function writeRow(
  row: V5Row,
  centers: number[],
  positions: Map<string, { x: number; y: number }>
): void {
  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    u.center = centers[i];
    const left = u.center - u.width / 2;
    for (let k = 0; k < u.members.length; k++) {
      positions.set(u.members[k], { x: left + k * SLOT.SLOT_W, y: row.y });
    }
  }
}

// Snap unit centers to the half-slot grid, left to right, never
// letting a unit round into its neighbor: rounding moves a center at
// most SNAP_GRID/2 px, and the monotone max() with the exact min gap
// (a multiple of SNAP_GRID) restores feasibility without drift
// accumulating — each unit re-rounds from its own solved value.
function snapRow(
  row: V5Row,
  positions: Map<string, { x: number; y: number }>
): void {
  const centers: number[] = new Array(row.units.length);
  let prev = -Infinity;
  for (let i = 0; i < row.units.length; i++) {
    const u = row.units[i];
    let c = Math.round(u.center / SNAP_GRID) * SNAP_GRID;
    if (i > 0) {
      const minC =
        prev + (row.units[i - 1].width + u.width) / 2 + SLOT.SIB_GAP;
      if (c < minC) c = minC;
    }
    centers[i] = c;
    prev = c;
  }
  writeRow(row, centers, positions);
}

function snapshotRowCenters(rows: V5Row[]): number[] {
  const out: number[] = [];
  for (const row of rows) for (const u of row.units) out.push(u.center);
  return out;
}

function maxCenterDelta(rows: V5Row[], before: number[]): number {
  let i = 0;
  let max = 0;
  for (const row of rows) {
    for (const u of row.units) {
      const d = Math.abs(u.center - before[i++]);
      if (d > max) max = d;
    }
  }
  return max;
}
