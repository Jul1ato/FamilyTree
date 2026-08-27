import type { TreeIndexes } from "../indexes";
import {
  SLOT,
  roundPx,
  LANE_COUNT,
  LANE_STEP,
  LANE_BASE_OFFSET,
  LONG_BUS_THRESHOLD,
} from "./types";
import { fnv1aHash, parentsKeyOf } from "./hash";

// V6 — Edge routing.
//
// Step 2.5: Lane-staggering with collision resolution. busY for each
// family group sits at parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP,
// where lane is the laneRaw (= fnv1aHash(parentsKeyOf(parents)) %
// LANE_COUNT) BUMPED via `claimLane` if a previously-emitted bus at the
// same parentBottomY occupies the same lane AND overlaps in x. Bumping
// is deterministic (lane+1, modulo LANE_COUNT) — same input always
// yields the same output, no randomness.
//
// `routeEdgesV4Reference` retains the original V4 midY formula so the
// bus-stripe regression test (Section 4.1a) can use it as a control
// proving the fixture exercises the bug.
//
// Per family group (parents-set → children-set), emit:
//   • trunk: vertical from couple-midpoint (or single parent) to busY
//   • bus:   horizontal at busY, spanning trunkX and all child centers
//   • drop:  vertical from busY down to each child's top
//
// Step 3 adds a long-bus curve fallback for families wider than
// LONG_BUS_THRESHOLD.
//
// Plus partner connectors (V4 unchanged):
//   • COUPLE        — partners with shared kids; horizontal between inner edges
//   • PARTNER-THIN  — partners without shared kids; faint dashed
//   • CROSS-GEN     — partners in different gens; diagonal
// Long-distance PARTNER-THIN and CROSS-GEN edges (>2*SLOT_W or
// >1.5*ROW_H) are always skipped. COUPLE edges are skipped only when the
// caller passes `maxCoupleSpanX` — see RouteOpts.

export type EdgeKind =
  // Tight families (busLength ≤ LONG_BUS_THRESHOLD): one trunk + one bus
  // (skipped if zero-length) + one drop per child.
  | "trunk"
  | "bus"
  | "drop"
  // Surgical L-bend variant of `drop`: emitted only when a drop's natural
  // x (= child card center) coincides in y with another family's vertical
  // (a single-parent trunk, or — since placement moved to the 130
  // half-slot grid — a couple midpoint just as easily). The drop is
  // drawn as a 4-segment polyline that detours through (cx + Δ) for the
  // top STUB_LEN px, then returns to cx and runs straight down to the
  // child. Visually: a tiny "step" near the bus, but the drop still
  // terminates at the child's exact center. See plan in
  // .claude/plans/okay-so-i-went-woolly-pascal.md.
  | "drop-bend"
  // Wide families (busLength > LONG_BUS_THRESHOLD): one asymmetric Bezier
  // per child instead of trunk-and-bus. Spec 1.4.
  | "long-bus-curve"
  // Additive: connects a family's `trunk` up to its own parents' couple
  // line, closing the 34px gap between the marriage line (drawn at card
  // mid-height) and where the trunk used to start floating on its own.
  // Only emitted for adjacent same-gen couples that actually get a
  // `couple` edge — see eligibility check in routeEdgesCore. Same
  // familyKey as the trunk it extends, so it folds into the same family
  // path with no renderer changes.
  | "trunk-riser"
  // Partner connectors.
  | "couple"
  | "partner-thin"
  | "cross-gen";

export interface RoutedEdge {
  kind: EdgeKind;
  // For straight edges (trunk, bus, drop, couple, partner-thin, cross-gen):
  //   points = [x1, y1, x2, y2].
  // For long-bus-curve:
  //   points = [parentBottomX, parentBottomY-STITCH, childCx, childTop+STITCH].
  //   The renderer derives cp1/cp2 from these endpoints per spec 1.4.
  // For drop-bend:
  //   points = [cx, busY,
  //             cx + Δ, busY,
  //             cx + Δ, busY + STUB_LEN,
  //             cx, busY + STUB_LEN,
  //             cx, childTop + STITCH]
  //   (5 vertices, 4 segments — renderer draws as polyline).
  // For trunk-riser:
  //   points = [trunkX, coupleLineY, trunkX, parentBottomY-STITCH] —
  //   the bottom endpoint is exactly the trunk's own start point, so
  //   the two segments read as one continuous line.
  points: number[];
  // Family identity. Set on every edge that belongs to a parents-set
  // family — trunk, bus, drop, drop-bend, long-bus-curve, trunk-riser,
  // and couple (couples with shared kids). Stable across renders so the
  // renderer can group same-family edges into a single SVG path (one
  // path per family) for hover highlighting. partner-thin and cross-gen
  // are not tied to a parents-set, so they leave this undefined.
  familyKey?: string;
  // V6 Step 3.5: debug overlay metadata. Populated on `bus` edges only;
  // consumed by debug-v2 page when `?debug=1` is set in the URL.
  meta?: BusMeta;
  // Set on partner edges (couple / partner-thin / cross-gen) whose
  // relation is flagged ended (divorce/separation, migration 0037).
  // Geometry is untouched — the renderer double-draws these edges with
  // a dashed overlay + label using the same `points`. endedYear is the
  // 4-digit year prefix of the decoded end date, or null if unknown.
  ended?: boolean;
  endedYear?: string | null;
}

function yearPrefix(date: string | null): string | null {
  const m = date ? /^(\d{4})/.exec(date) : null;
  return m ? m[1] : null;
}

export interface BusMeta {
  lane: number;            // 0..31 (post-claimLane)
  parentsKeyHash: string;  // first 6 hex chars of fnv1aHash(parentsKeyOf(parents))
  busLength: number;       // busRight - busLeft, px
}

const HALF_CARD = SLOT.SLOT_W / 2;
const STITCH = 1;
// drop-bend geometry (see EdgeKind comment above). 6 px is enough to be
// visibly distinct on close zoom while imperceptible at fit-to-screen.
const BEND_STUB_X = 6;
const BEND_STUB_Y = 6;

// V6 production routing entry-point. Step 2.5: lane-staggered busY with
// claimLane collision resolution. The state map is created per
// `routeEdges` call so consecutive layouts don't bleed lane-occupancy
// state into each other.
export interface RouteOpts {
  // Maximum horizontal span, in px, that a same-row family connector may
  // cover before it is treated as spanning two disjoint parts of the
  // canvas rather than joining a family.
  //
  // Default Infinity — every existing caller and every golden snapshot
  // sees exactly the routing they saw before this option existed.
  // computePedigreeLayoutV3 passes a real value ONLY when leftover-
  // component packing actually placed someone (see component-packing.ts).
  //
  // Two hazards it defuses, both invisible to layout-lint (which checks
  // that endpoints meet cards, not how far a line travels to get there):
  //
  //   1. The shared-kid `couple` branch below has no long-distance skip,
  //      unlike `cross-gen` and `partner-thin`. Two spouses whose blood
  //      families were packed into different blocks are still a couple
  //      with a shared child, so a horizontal connector is emitted at
  //      card mid-height spanning the whole gap — hundreds of thousands
  //      of pixels of line drawn straight through every card in between.
  //
  //   2. A family whose two parents ended up in different blocks routes
  //      its trunk to the MIDPOINT of the two, which can be nowhere near
  //      either parent or any of the children. (The `long-bus-curve`
  //      fallback that might have softened this is dead code:
  //      LONG_BUS_THRESHOLD is Infinity.) Such families are re-routed as
  //      single-parent, anchored on whichever parent is nearer the
  //      children.
  //
  // A long bus in the ordinary case — parents in the main cone, children
  // in a packed block — is left alone on purpose: it rides the empty
  // inter-row band and is the only thing showing the connection.
  maxCoupleSpanX?: number;
}

export function routeEdges(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>,
  opts: RouteOpts = {}
): RoutedEdge[] {
  // Map<parentBottomY, Map<lane, Array<[busLeft, busRight]>>>.
  // Keying by parentBottomY (not gen) so cross-gen couples whose
  // parentBottomY = max(p1.bottom, p2.bottom) collide-detect correctly
  // against same-y families from a different gen.
  const occupiedByParentBottomY = new Map<
    number,
    Map<number, Array<[number, number]>>
  >();
  // Every lane a parent's OTHER families have already claimed, across
  // the whole call (not scoped to one parentBottomY — two families of
  // the same parent normally share it anyway, since the parent's card
  // has one fixed y; when they don't, their buses are already far
  // apart in Y and this constraint is harmlessly conservative). This is
  // what actually separates Peter×Meta's bus from Peter×Liesbet's: the
  // hash-derived lane alone can put them 0-8px apart even though they
  // never x-overlap (single-parent-shared families often don't).
  const lanesByParent = new Map<string, number[]>();
  const computeBusY: ComputeBusY = (
    parentBottom,
    _childTop,
    parents,
    busLeft,
    busRight
  ) => {
    const hash = fnv1aHash(parentsKeyOf(parents));
    const laneRaw = hash % LANE_COUNT;
    const lane = claimLane(
      laneRaw,
      [busLeft, busRight],
      occupiedByParentBottomY,
      parentBottom,
      parents,
      lanesByParent
    );
    const busY = roundPx(parentBottom + LANE_BASE_OFFSET + lane * LANE_STEP);
    const meta: BusMeta = {
      lane,
      parentsKeyHash: hash.toString(16).padStart(8, "0").slice(0, 6),
      busLength: busRight - busLeft,
    };
    return { busY, meta };
  };
  return routeEdgesCore(
    indexes,
    positions,
    computeBusY,
    opts.maxCoupleSpanX ?? Number.POSITIVE_INFINITY
  );
}

// Minimum lane separation (in lane units, i.e. × LANE_STEP px) enforced
// between any two families that share a parent — see `lanesByParent`
// in `routeEdges`. 2 lanes = 16px: enough that two buses off the same
// parent read as visibly distinct lines, not a single stripe.
const MIN_SHARED_PARENT_LANE_GAP = 2;

// Mutates `occupiedByParentBottomY` (and `lanesByParent`, if parents are
// given) by claiming a lane for the given bus. Starts at `laneRaw` and
// bumps (lane+1, modulo LANE_COUNT) until it finds a lane that is BOTH:
//   (a) not x-overlapping any existing bus already at that lane for
//       this parentBottomY, and
//   (b) at least MIN_SHARED_PARENT_LANE_GAP lanes away from every lane
//       already claimed by any of THIS family's parents (from any of
//       their other families, at any parentBottomY) — so two marriages
//       of the same parent never land on near-coincident buses even
//       when they don't x-overlap.
// Returns the claimed lane.
//
// `parents`/`lanesByParent` default to a vacuous constraint (no parents
// tracked) so single-marriage families, and every existing direct
// caller/test, see identical behavior to before Change B.
//
// After LANE_COUNT bumps every lane is full at this parentBottomY with
// overlap (extreme density, ≥32 same-y x-overlapping families, or a
// parent with many close-lane marriages). Returns laneRaw and accepts
// the visual collision; the cross-family-collision lint added in
// Step 4 will surface it.
//
// Exported for direct unit tests; production callers go through
// `routeEdges`.
export function claimLane(
  laneRaw: number,
  newBusXRange: [number, number],
  occupiedByParentBottomY: Map<number, Map<number, Array<[number, number]>>>,
  parentBottomY: number,
  parents: string[] = [],
  lanesByParent: Map<string, number[]> = new Map()
): number {
  let occupiedAtLane = occupiedByParentBottomY.get(parentBottomY);
  if (!occupiedAtLane) {
    occupiedAtLane = new Map<number, Array<[number, number]>>();
    occupiedByParentBottomY.set(parentBottomY, occupiedAtLane);
  }

  const recordForParents = (lane: number): void => {
    for (const pid of parents) {
      const arr = lanesByParent.get(pid);
      if (arr) arr.push(lane);
      else lanesByParent.set(pid, [lane]);
    }
  };

  const tooCloseToSharedParent = (lane: number): boolean =>
    parents.some((pid) =>
      (lanesByParent.get(pid) ?? []).some(
        (claimed) => Math.abs(claimed - lane) < MIN_SHARED_PARENT_LANE_GAP
      )
    );

  let lane = laneRaw;
  for (let attempt = 0; attempt < LANE_COUNT; attempt++) {
    const ranges = occupiedAtLane.get(lane) ?? [];
    const overlapsX = ranges.some(
      ([l, r]) => !(newBusXRange[1] < l || newBusXRange[0] > r)
    );
    if (!overlapsX && !tooCloseToSharedParent(lane)) {
      const next = occupiedAtLane.get(lane) ?? [];
      next.push(newBusXRange);
      occupiedAtLane.set(lane, next);
      recordForParents(lane);
      return lane;
    }
    lane = (lane + 1) % LANE_COUNT;
  }
  // Fully saturated at this parentBottomY — accept collision. x-overlap
  // bookkeeping is unchanged (the colliding bus is NOT recorded into
  // `occupiedAtLane`, exactly as before Change B) but the shared-parent
  // record still gets the lane, so a later family of the same parent
  // doesn't silently collide with this one too.
  recordForParents(laneRaw);
  return laneRaw;
}

// V4 reference routing — preserved verbatim for the bus-stripe regression
// test (Section 4.1a). busY is always midY, never lane-staggered. This
// is what produces the visible bus-stripe bug on dense same-gen rows;
// the regression test relies on it as a control to prove the fixture
// reproduces the bug.
export function routeEdgesV4Reference(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>
): RoutedEdge[] {
  return routeEdgesCore(
    indexes,
    positions,
    midYBus,
    Number.POSITIVE_INFINITY
  );
}

function midYBus(
  parentBottom: number,
  childTop: number
): { busY: number; meta?: BusMeta } {
  return { busY: roundPx((parentBottom + childTop) / 2) };
}

// Build the SVG path string for a long-bus-curve edge per spec 1.4.
// The curve starts at the parent's bottom-stitched (trunkX, parentBottomY-STITCH)
// and ends at the child's top-stitched (childCx, childTopY+STITCH).
// Control points are asymmetric: cp1 at 70% of the dy at trunkX; cp2 at
// 85% of the dy at childCx. This pushes the horizontal swing near the
// child end, away from midY, avoiding the V5 stripe failure mode.
//
// Step 6 will consume this from the debug page renderer.
export function longBusCurvePath(
  trunkX: number,
  startY: number,
  childCx: number,
  endY: number
): string {
  // startY = parentBottomY - STITCH; endY = childTopY + STITCH.
  // Recover parentBottom and childTop:
  const parentBottom = startY + STITCH;
  const childTop = endY - STITCH;
  const dy = childTop - parentBottom;
  const cp1y = roundPx(parentBottom + dy * 0.7);
  const cp2y = roundPx(parentBottom + dy * 0.85);
  return `M${trunkX} ${startY} C${trunkX} ${cp1y} ${childCx} ${cp2y} ${childCx} ${endY}`;
}

type ComputeBusY = (
  parentBottom: number,
  childTop: number,
  parents: string[],
  busLeft: number,
  busRight: number
) => { busY: number; meta?: BusMeta };

function routeEdgesCore(
  indexes: TreeIndexes,
  positions: Map<string, { x: number; y: number }>,
  computeBusY: ComputeBusY,
  maxCoupleSpanX: number
): RoutedEdge[] {
  const edges: RoutedEdge[] = [];

  // Group children by parent-set so each family is one trunk-and-bus.
  const byParents = new Map<string, { parents: string[]; children: string[] }>();
  for (const [childId] of positions) {
    const parentsAll = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (parentsAll.length === 0) continue;
    // Cap at 2 parents alphabetically (Section 3.1: 3+ parents = data error).
    const parents =
      parentsAll.length > 2
        ? parentsAll.slice().sort().slice(0, 2)
        : parentsAll.slice().sort();
    const key = parents.join("|");
    let group = byParents.get(key);
    if (!group) {
      group = { parents, children: [] };
      byParents.set(key, group);
    }
    group.children.push(childId);
  }

  // Which same-gen partner pairs actually share a placed child — i.e.
  // will get a `couple` connector below. Built here (not just before
  // the partner-edges loop, where it used to live) so pass 1 can also
  // consult it: a trunk-riser only makes sense sprouting from a couple
  // line that is actually drawn.
  const sharedKidPair = new Set<string>();
  for (const [childId] of positions) {
    const ps = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (ps.length !== 2) continue;
    const [a, b] = ps.slice().sort();
    sharedKidPair.add(`${a}|${b}`);
  }

  // ── Pass 1 — compute family geometry with NO jitter; trunks at exact
  // couple-midpoint (or single parent center), drops at exact child
  // centers. Long-bus families short-circuit straight into edges; tight
  // families are buffered into `families` for collision-aware emission
  // in pass 3.
  interface FamilyRouting {
    parents: string[];
    trunkX: number;
    parentBottomY: number;
    childTopY: number;
    busY: number;
    busLeft: number;
    busRight: number;
    childCenters: number[];
    // Per-child top y, parallel to childCenters. Children of one
    // family USED to share a row by construction, so a single family
    // childTopY was enough; seam shelving (component-packing.ts) can
    // now legitimately split a family between the main band and a
    // shelf row, and each drop has to terminate at ITS child's top —
    // not at the topmost sibling's row, hundreds of px away.
    childTopYs: number[];
    meta?: BusMeta;
    familyKey: string;
    // Set only when this family qualifies for a trunk-riser (see
    // eligibility check below): the y of the couple line it should
    // sprout from.
    riserCoupleY?: number;
  }
  const families: FamilyRouting[] = [];

  for (const { parents: parentsRaw, children } of byParents.values()) {
    // A parents-set whose two halves are further apart than
    // maxCoupleSpanX is not a couple standing side by side — it is one
    // parent in the main layout and one in a packed block on the far
    // side of the canvas. Routing from their midpoint would put the
    // trunk in empty space between the two. Re-route as single-parent,
    // anchored on whichever parent is nearer the children's centre, so
    // the bus still lands on the family it belongs to.
    let parents = parentsRaw;
    if (parents.length === 2 && Number.isFinite(maxCoupleSpanX)) {
      const a = positions.get(parents[0])!;
      const b = positions.get(parents[1])!;
      if (Math.abs(a.x - b.x) > maxCoupleSpanX) {
        let sum = 0;
        for (const cid of children) sum += positions.get(cid)!.x;
        const childCenterX = sum / children.length;
        parents =
          Math.abs(a.x - childCenterX) <= Math.abs(b.x - childCenterX)
            ? [parents[0]]
            : [parents[1]];
      }
    }

    let trunkX: number;
    let parentBottomY: number;
    let riserCoupleY: number | undefined;
    if (parents.length === 1) {
      const p = positions.get(parents[0])!;
      trunkX = roundPx(p.x + HALF_CARD);
      parentBottomY = roundPx(p.y + SLOT.CARD_H);
    } else {
      // 2 parents (already capped). Section 1.4a: trunkX = midpoint of
      // the two card centers; parentBottomY = lower partner's bottom
      // (cross-gen-safe).
      //
      // This midpoint used to land on a slot boundary (a multiple of
      // SLOT_W) and so could never coincide with a drop x. That was
      // true of the old 260-stride grid only: placement now snaps to
      // the 130 half-slot grid, so couple midpoints and drop x's share
      // one grid and can collide. Pass 2 below is what catches it.
      const p1 = positions.get(parents[0])!;
      const p2 = positions.get(parents[1])!;
      trunkX = roundPx((p1.x + HALF_CARD + p2.x + HALF_CARD) / 2);
      parentBottomY = roundPx(Math.max(p1.y + SLOT.CARD_H, p2.y + SLOT.CARD_H));

      // trunk-riser eligibility: same row, strictly adjacent slots (so
      // trunkX sits in the empty inter-card gap and the riser can't cut
      // through a third card), and an actual couple line will be drawn
      // for this exact pair. `parents` is already sorted here (from the
      // byParents grouping), so this key matches sharedKidPair's.
      //
      // sharedKidPair alone is NOT sufficient: it only means these two
      // people share a placed child, not that a `couple` edge exists —
      // the couple-edge loop below also requires the pair to be
      // recorded in `indexes.partnersOf` (co-parents with no partner
      // relation on file share a child but draw no couple line, and a
      // riser with nothing to sprout from would be worse than the gap
      // it replaces).
      const sameRow = p1.y === p2.y;
      const adjacent = Math.abs(p1.x - p2.x) === SLOT.SLOT_W;
      const hasCoupleLine =
        sharedKidPair.has(`${parents[0]}|${parents[1]}`) &&
        (indexes.partnersOf.get(parents[0]) ?? []).includes(parents[1]);
      if (sameRow && adjacent && hasCoupleLine) {
        riserCoupleY = roundPx(p1.y + SLOT.CARD_H / 2);
      }
    }

    // Children usually share a row; the family-level childTopY (min)
    // still anchors busY and the long-bus start. Per-child tops feed
    // the drop endpoints — see the FamilyRouting field comment.
    let minChildY = Infinity;
    const childCenters: number[] = [];
    const childTopYs: number[] = [];
    for (const cid of children) {
      const cp = positions.get(cid)!;
      childCenters.push(roundPx(cp.x + HALF_CARD));
      childTopYs.push(roundPx(cp.y));
      if (cp.y < minChildY) minChildY = cp.y;
    }
    const childTopY = roundPx(minChildY);

    const busLeft = Math.min(trunkX, ...childCenters);
    const busRight = Math.max(trunkX, ...childCenters);
    const busLength = busRight - busLeft;

    // Identity is the REAL parents-set, not the re-routed one, so hover
    // grouping and the couple connector agree on which family this is.
    const familyKey = parentsKeyOf(parentsRaw);

    if (busLength > LONG_BUS_THRESHOLD) {
      // Wide family: emit one asymmetric Bezier per child instead of
      // trunk + bus + drops. Spec 1.4. The horizontal portion of each
      // curve sits near the child end (cp1 at 70%, cp2 at 85% down)
      // so curves don't pile up into a horizontal stripe near midY.
      // No trunk/bus emitted for this family — INV-8 requires children
      // to terminate in EITHER drops OR long-bus-curves, never both.
      const startY = parentBottomY - STITCH;
      for (let ci = 0; ci < childCenters.length; ci++) {
        edges.push({
          kind: "long-bus-curve",
          points: [trunkX, startY, childCenters[ci], childTopYs[ci] + STITCH],
          familyKey,
        });
      }
      continue;
    }

    const { busY, meta } = computeBusY(
      parentBottomY,
      childTopY,
      parents,
      busLeft,
      busRight
    );

    families.push({
      parents,
      trunkX,
      parentBottomY,
      childTopY,
      busY,
      busLeft,
      busRight,
      childCenters,
      childTopYs,
      meta,
      familyKey,
      riserCoupleY,
    });
  }

  // ── Pass 2 — collision detection. Index every vertical (trunks +
  // drops) by x. Where ≥2 families have a vertical at the same x with
  // overlapping y-ranges, the drop side(s) of the collision are flagged
  // for L-bend rewriting in pass 3. Only drop-vs-trunk is remediated.
  //
  // STALE RATIONALE (kept as a warning, not as a reason): this used to
  // say trunk-trunk collisions were "structurally impossible on a
  // uniform 260-stride grid", because couple midpoints landed on slot
  // boundaries and single-parent trunks on slot centers. Placement now
  // snaps cards to the 130 half-slot grid, so both kinds share one grid
  // and CAN coincide — measured at 1552 of 4177 couple trunks off the
  // 260 boundary across the fixture suite. Two trunks at the same x
  // with overlapping y are therefore reachable; pass 3 visits the pair
  // but remediates only the drop side, so a trunk-trunk pair is
  // silently discarded. Pre-existing and unchanged, but do not delete
  // a check on the strength of the old claim.
  interface VerticalRef {
    x: number;
    yMin: number;
    yMax: number;
    familyIdx: number;
    kind: "trunk" | "drop";
    childIdx?: number; // only set when kind === "drop"
  }
  const verticals: VerticalRef[] = [];
  for (let i = 0; i < families.length; i++) {
    const f = families[i];
    verticals.push({
      x: f.trunkX,
      yMin: f.parentBottomY - STITCH,
      yMax: f.busY,
      familyIdx: i,
      kind: "trunk",
    });
    if (f.riserCoupleY !== undefined) {
      // Belt-and-suspenders: the riser is a genuine vertical too (same
      // x as the trunk, contiguous y range just above it), so register
      // it for pass-3 L-bend collision detection like any other trunk
      // segment — never bent itself, but a drop that happens to share
      // this x still gets flagged against it.
      verticals.push({
        x: f.trunkX,
        yMin: f.riserCoupleY,
        yMax: f.parentBottomY - STITCH,
        familyIdx: i,
        kind: "trunk",
      });
    }
    for (let j = 0; j < f.childCenters.length; j++) {
      // Deliberately NOT normalized: an UPWARD drop (child above the
      // bus — a cross-gen cycle, or a seam-shelved family reaching back
      // to its main-band child) registers an inverted, hence empty,
      // range and is skipped by the overlap test below. That is the
      // long-standing behaviour the golden snapshots freeze (the cycle
      // fixture draws its two coincident verticals straight), so seam
      // drops inherit it rather than becoming the one class that bends.
      verticals.push({
        x: f.childCenters[j],
        yMin: f.busY,
        yMax: f.childTopYs[j] + STITCH,
        familyIdx: i,
        kind: "drop",
        childIdx: j,
      });
    }
  }
  const verticalsByX = new Map<number, VerticalRef[]>();
  for (const v of verticals) {
    const arr = verticalsByX.get(v.x);
    if (arr) arr.push(v);
    else verticalsByX.set(v.x, [v]);
  }
  const collisionDrops = new Set<string>(); // key: `${familyIdx}:${childIdx}`
  for (const arr of verticalsByX.values()) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i];
        const b = arr[j];
        if (a.familyIdx === b.familyIdx) continue;
        const lo = Math.max(a.yMin, b.yMin);
        const hi = Math.min(a.yMax, b.yMax);
        if (hi - lo <= 0) continue;
        // Mark every drop side of the colliding pair. Trunks stay
        // straight (visual symmetry with their couple connector or
        // single parent center).
        if (a.kind === "drop") {
          collisionDrops.add(`${a.familyIdx}:${a.childIdx}`);
        }
        if (b.kind === "drop") {
          collisionDrops.add(`${b.familyIdx}:${b.childIdx}`);
        }
      }
    }
  }

  // ── Pass 3 — emit edges. Trunks and buses unchanged; drops are
  // straight verticals unless flagged for L-bend rewriting.
  for (let i = 0; i < families.length; i++) {
    const f = families[i];
    edges.push({
      kind: "trunk",
      points: [f.trunkX, f.parentBottomY - STITCH, f.trunkX, f.busY],
      familyKey: f.familyKey,
    });

    if (f.riserCoupleY !== undefined) {
      edges.push({
        kind: "trunk-riser",
        points: [f.trunkX, f.riserCoupleY, f.trunkX, f.parentBottomY - STITCH],
        familyKey: f.familyKey,
      });
    }

    // Skip zero-length bus (single child centered under trunk).
    if (f.busRight > f.busLeft) {
      edges.push({
        kind: "bus",
        points: [f.busLeft, f.busY, f.busRight, f.busY],
        meta: f.meta,
        familyKey: f.familyKey,
      });
    }

    for (let j = 0; j < f.childCenters.length; j++) {
      const cx = f.childCenters[j];
      const childEndY = f.childTopYs[j] + STITCH;
      const colliding = collisionDrops.has(`${i}:${j}`);
      if (!colliding) {
        edges.push({
          kind: "drop",
          points: [cx, f.busY, cx, childEndY],
          familyKey: f.familyKey,
        });
        continue;
      }
      // L-bend: detour through cx + Δ for the top STUB_LEN px, then
      // return to cx and run straight to the child. Δ is +BEND_STUB_X
      // (always rightward) — deterministic, and since every card x and
      // hence every trunk/drop x is a multiple of 130, an offset of 6
      // px lands off that grid entirely, so the stub itself can't
      // coincide with another family's vertical. (The old wording said
      // "slot.x + 136 mod 260"; the reasoning survives the 130 snap,
      // the arithmetic does not.)
      const offsetX = roundPx(cx + BEND_STUB_X);
      edges.push({
        kind: "drop-bend",
        points: [
          cx,
          f.busY,
          offsetX,
          f.busY,
          offsetX,
          f.busY + BEND_STUB_Y,
          cx,
          f.busY + BEND_STUB_Y,
          cx,
          childEndY,
        ],
        familyKey: f.familyKey,
      });
    }
  }

  // ── Partner edges (couple / partner-thin / cross-gen) ──────────
  // sharedKidPair was built above, before pass 1.
  const seenPair = new Set<string>();
  for (const [a, partners] of indexes.partnersOf) {
    if (!positions.has(a)) continue;
    for (const b of partners) {
      if (!positions.has(b)) continue;
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seenPair.has(k)) continue;
      seenPair.add(k);
      const marriage = indexes.partnerMarriage.get(k);
      const ended = marriage?.isEnded ?? false;
      const endedYear = ended ? yearPrefix(marriage!.endDate) : null;
      const ap = positions.get(a)!;
      const bp = positions.get(b)!;
      const sameGen = ap.y === bp.y;
      const ax = roundPx(ap.x + HALF_CARD);
      const ay = roundPx(ap.y + SLOT.CARD_H / 2);
      const bx = roundPx(bp.x + HALF_CARD);
      const by = roundPx(bp.y + SLOT.CARD_H / 2);

      const dx = Math.abs(ax - bx);
      const dy = Math.abs(ay - by);
      const longDistance =
        dx > SLOT.SLOT_W * 2 || dy > SLOT.ROW_H * 1.5;

      if (!sameGen) {
        if (longDistance) continue;
        edges.push({ kind: "cross-gen", points: [ax, ay, bx, by], ended, endedYear });
      } else if (sharedKidPair.has(k)) {
        // The one branch that historically had NO long-distance skip.
        // Harmless while every card is in one connected layout; once
        // leftover components are packed off to the side, a couple split
        // across two blocks draws a full-width horizontal line at card
        // mid-height through every card between them.
        if (dx > maxCoupleSpanX) continue;
        const [left, right] = ax < bx ? [ap, bp] : [bp, ap];
        // Card occupies [slotX + slotPad, slotX + slotPad + CARD_W].
        // The couple connector spans the GAP between visible card edges,
        // stitching 1 px into each card's inner edge.
        const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
        const innerLeft = left.x + slotPad + SLOT.CARD_W - STITCH;
        const innerRight = right.x + slotPad + STITCH;
        edges.push({
          kind: "couple",
          points: [innerLeft, ay, innerRight, ay],
          familyKey: parentsKeyOf([a, b]),
          ended,
          endedYear,
        });
      } else {
        if (longDistance) continue;
        edges.push({ kind: "partner-thin", points: [ax, ay, bx, by], ended, endedYear });
      }
    }
  }

  return edges;
}
