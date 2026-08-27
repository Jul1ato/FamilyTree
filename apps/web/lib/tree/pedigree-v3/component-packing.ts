import type { TreeIndexes } from "../indexes";
import { assignGenerations } from "./layering";
import { classifyLineage } from "./lineage-roles";
import { placeV4 } from "./placement-v4";
import { placeV5 } from "./placement-v5";
import { resolveCollisions } from "./collision-resolution";
import { SLOT } from "./types";

// Leftover-component packing — the "Everyone in the tree" completeness
// pass.
//
// The problem it solves. `computeRelatedSet(mode: "everyone")` returns
// every id in the tree, but the placement phases are focal-anchored:
// `classifyLineage` only assigns a role to people it can reach FROM the
// focal (ancestors, descendants, ancestor-siblings, cousins, and exactly
// one spouse hop), and `placeV5`/`placeV4` place only people who have a
// role. Everyone else — separate uploaded branches with no marriage
// linking them, a spouse's parents and siblings, a spouse-of-a-spouse
// chain — is silently absent from `positions`, so they never reach the
// node map and never render. On Julian's 13k-person tree that was 972
// people shown out of ~13,000, under a filter whose own description
// promises "including branches that are not connected".
//
// The fix. After the main placement, take everything in `allowed` that
// was NOT placed, split it into connected components, and lay each one
// out with the SAME pipeline (assignGenerations → classifyLineage →
// placeV5/placeV4) using its own local anchor. Each solved block is then
// translated as a rigid body into free space to the right of the main
// layout, vertically aligned to whatever it attaches to.
//
// Why re-run the same placer instead of writing a new one: the frozen
// v4 placer and the v5 PAV solver are the two things in this codebase
// that know how to make a pedigree look like a pedigree. A component of
// 400 people is just a smaller tree; running the real placer on it gives
// packed blocks that look like the main one, and it means this module
// contains no positional rules of its own (the failure mode that the V5
// refactor existed to end).
//
// The pass is a strict no-op when every allowed person was already
// placed, which is the case for every existing fixture — that is what
// keeps the golden snapshots byte-identical.

// Horizontal gap between two packed blocks. The minimum SAFE value is
// SLOT_W (that is what resolveCollisions considers non-overlapping);
// 3 slots reads as "these are separate families" at fit-to-screen zoom
// without wasting a screen of empty canvas per block.
export const COMPONENT_GAP_X = SLOT.SLOT_W * 3;

// Blocks that are a single column wide (a lone in-law, a childless
// couple's stub) get a tighter gap — a wall of one-card blocks each
// followed by 780 px of nothing looks like a rendering failure.
const SINGLE_CARD_GAP_X = SLOT.SLOT_W;

// Fed to `routeEdges` as `maxCoupleSpanX` when this pass placed
// anything. See the header comment in edge-routing.ts: a couple whose
// two halves land in different blocks would otherwise draw a horizontal
// line hundreds of thousands of pixels long, straight through every card
// in the row. 6 slots is far wider than any legitimate couple connector
// (couples are adjacent slots; the widest same-row partner edge in the
// fixture suite is under 2 slots) and far narrower than any cross-block
// span (min COMPONENT_GAP_X + a block = 4+ slots).
export const FAR_COUPLE_SPAN_X = SLOT.SLOT_W * 6;

// Half a slot — the grid quantum every placer snaps to (see HALF_CARD in
// placement-shared.ts). The adjacency search below steps in these units
// so a candidate slot is always one the placers themselves could have
// produced.
const HALF_SLOT = SLOT.SLOT_W / 2;

// How far the adjacency search is willing to walk off the desired x
// before giving up and falling back to the strip. 80 half-slots is 40
// full slots either side — about 10,400 px, several families wide — so
// giving up happens only in genuinely dense neighbourhoods, and even
// then the block is no worse off than before this change (strip
// placement, today's behaviour).
export const MAX_PACK_SEARCH_STEPS = 80;

// Per-row occupancy of already-committed card left edges (main layout +
// every block committed so far this pass), used to find a slot next to
// a block's attachment point that nothing else already occupies. Rows
// are keyed by y, which is always an exact ROW_H multiple (see the
// gen-rebase note on the commit step below) so plain `===` grouping is
// exact — no float-bucketing needed. `isFree` mirrors the EXACT
// non-overlap criterion `resolveCollisions` enforces (`collision-
// resolution.ts`: minimum left-edge spacing = SLOT_W, GROUP_GAP = 0) so
// a slot this reports free is one the global collision pass will not
// need to touch, which is what keeps the "resolveCollisions is a no-op"
// canary green.
export class RowOccupancy {
  private rows = new Map<number, number[]>();

  isFree(x: number, y: number): boolean {
    const xs = this.rows.get(y);
    if (!xs || xs.length === 0) return true;
    // Binary search for the first entry >= x; only the immediate
    // neighbours on either side can be within SLOT_W.
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (xs[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    if (lo < xs.length && xs[lo] - x < SLOT.SLOT_W) return false;
    if (lo > 0 && x - xs[lo - 1] < SLOT.SLOT_W) return false;
    return true;
  }

  addCard(x: number, y: number): void {
    let xs = this.rows.get(y);
    if (!xs) {
      xs = [];
      this.rows.set(y, xs);
    }
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (xs[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    xs.splice(lo, 0, x);
  }
}

// Searches outward from `dx0` (the translation that would put the
// winning attachment exactly at its target x) in half-slot steps for a
// translation under which every member of `localPos` lands on a free
// cell, right-first so the result is deterministic regardless of
// insertion order. Returns `null` when nothing within
// `MAX_PACK_SEARCH_STEPS` works, which the caller treats as "fall back
// to the strip" — never as an error.
export function findNearestFreeDx(
  localPos: Map<string, { x: number; y: number }>,
  dy: number,
  dx0: number,
  occupancy: RowOccupancy
): number | null {
  const members = Array.from(localPos.values());
  const fits = (dx: number): boolean => {
    for (const lp of members) {
      if (!occupancy.isFree(lp.x + dx, lp.y + dy)) return false;
    }
    return true;
  };
  if (fits(dx0)) return dx0;
  for (let step = 1; step <= MAX_PACK_SEARCH_STEPS; step++) {
    const right = dx0 + step * HALF_SLOT;
    if (fits(right)) return right;
    const left = dx0 - step * HALF_SLOT;
    if (fits(left)) return left;
  }
  return null;
}

// Structurally identical to index.ts's PlacementVersion. Declared here
// rather than imported so this module never imports from its own
// importer, not even a type.
export type PackingPlacement = "v4" | "v5";

export type PackingMode = "on" | "off";

const DEFAULT_PACKING: PackingMode = "on";

// Resolution order mirrors `resolvePlacement` exactly: explicit opt >
// NEXT_PUBLIC_PEDIGREE_PACKING env > built-in default. The kill switch
// exists because this changes what "everyone" renders on real data;
// `?packing=off` restores the pre-fix behaviour byte for byte.
export function resolvePacking(explicit?: PackingMode): PackingMode {
  if (explicit === "on" || explicit === "off") return explicit;
  const env =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_PEDIGREE_PACKING
      : undefined;
  if (env === "on" || env === "off") return env;
  return DEFAULT_PACKING;
}

// One way a packed block can be tied to something already placed.
// `rowDelta` is where the block member sits relative to the placed
// person: one row BELOW a parent, one row ABOVE a child, level with a
// partner.
interface Attachment {
  rank: 0 | 1;
  member: string;
  other: string;
  dy: number;
  /** Desired x for `member` — same column as a parent/child, one slot
   *  right of a partner. Feeds the adjacency search below. */
  targetX: number;
}

const ATTACH_KINDS: Array<{
  rank: 0 | 1;
  rowDelta: number;
  targetX: (otherX: number) => number;
  of: (ix: TreeIndexes) => Map<string, string[]>;
}> = [
  { rank: 0, rowDelta: SLOT.ROW_H, targetX: (x) => x, of: (ix) => ix.parentsOf },
  { rank: 0, rowDelta: -SLOT.ROW_H, targetX: (x) => x, of: (ix) => ix.childrenOf },
  {
    rank: 1,
    rowDelta: 0,
    targetX: (x) => x + SLOT.SLOT_W,
    of: (ix) => ix.partnersOf,
  },
];

// Parent/child attachments (rank 0) outrank partner attachments (rank
// 1): when a block has both, honouring the marriage first can leave
// every parent-child row in the block one generation out of step with
// the main tree, which is the more visible error. Ties break on member
// id then placed id so the choice is independent of Map iteration order.
function betterAttachment(a: Attachment, b: Attachment): boolean {
  if (a.rank !== b.rank) return a.rank < b.rank;
  if (a.member !== b.member) return a.member < b.member;
  return a.other < b.other;
}

export interface PackingResult {
  /** People this pass added to `positions`. 0 ⇒ nothing changed. */
  placedCount: number;
  /** Connected components laid out via the placement pipeline. */
  componentCount: number;
  /** People with no relations at all, laid out in the trailing grid. */
  gridCount: number;
  /** Placement passes consumed (> componentCount when residuals recur). */
  passes: number;
  /** Blocks relocated onto shelves below the main band. */
  shelvedClusters: number;
  /** Shelf rows used. 0 ⇒ everything stayed in the horizontal strip. */
  shelfRows: number;
  /** Blocks placed adjacent to their attachment (the fix this counts). */
  adjacentBlocks: number;
  /** Blocks that had an attachment but the adjacency search failed, so
   *  they fell back to the strip — today's pre-fix behaviour for that
   *  block specifically. */
  stripFallbacks: number;
  /** Main-tied blockLink clusters relocated onto seam shelves — the
   *  fix for a block that IS tied to the main tree but whose adjacency
   *  search failed, so it fell into the far strip anyway. See
   *  `relocateSeamShelves`. */
  seamShelvedClusters: number;
  /** Shelf rows the seam pass used. 0 ⇒ nothing was seam-relocated. */
  seamShelfRows: number;
}

const EMPTY_RESULT: PackingResult = {
  placedCount: 0,
  componentCount: 0,
  gridCount: 0,
  passes: 0,
  shelvedClusters: 0,
  shelfRows: 0,
  adjacentBlocks: 0,
  stripFallbacks: 0,
  seamShelvedClusters: 0,
  seamShelfRows: 0,
};

// Shelf packing target aspect. After the sequential pass, blocks that
// hang off the main tree stay in the strip beside it (their connectors
// have to keep making sense), but blocks with no link to anything else
// are rigid bodies we are free to move — and laying 400 of them out in
// ONE row is what made "iedereen" 2.3 million pixels wide against a 4k
// tall band, i.e. an aspect ratio of 500:1. No viewport can fit that, so
// "Passend maken" gave up and fit the height only, which is the "fit
// shows me a stripe of specks" report.
//
// Packing them into shelves of width √(area × ratio) targets a roughly
// screen-shaped block instead. 1.8 rather than 1.0 because the free
// blocks are individually wider than they are tall, and a landscape
// target wastes less end-of-shelf space on them.
const SHELF_ASPECT = 1.8;

// One empty generation row above and below each shelf, so a shelf
// boundary reads as a boundary and no two blocks can share a row.
const SHELF_GAP_ROWS = 2;

// How lopsided the plain strip has to get before shelving is worth its
// cost. A block in the strip sits at the row of the person it married
// into, which is genuinely useful — but only while you can see both ends
// of the connector. At 12:1 the layout still fits a window at half the
// vertical zoom it could otherwise use, so a handful of in-law blocks
// keeps the alignment. Past that, alignment you cannot see loses to
// being able to see the tree at all.
const SHELF_TRIGGER_ASPECT = 12;

// …and an absolute floor, because aspect alone fires on trivia. A
// five-person marriage chain is one row tall, so ANY strip beside it is
// lopsided by ratio — but the whole thing is 2,600 px wide and fits a
// phone. 20,000 px is roughly a dozen screens at 100%: past that the
// user is scrolling to find people, which is the problem shelving
// solves. Below it, nothing moves and the layout is byte-identical to
// what the strip produced.
const SHELF_MIN_W = 20_000;

// Block record kept for the relocation pass below: final coordinates as
// the sequential loop committed them, plus the ids to translate.
interface PackedBlock {
  ids: string[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Horizontal gap this block reserved after itself in the strip. */
  gapAfter: number;
  /** True when this block fell back to `packCursor` (the adjacency
   *  search failed or there was nothing to attach to). Free-cluster
   *  shelving does not care where a block landed — only whether it is
   *  main-tied — but seam shelving specifically targets blocks that
   *  both attach to the main tree AND had nowhere adjacent to land. */
  placedInStrip: boolean;
  /** The winning attachment's target, when that attachment's `other`
   *  is a person in the MAIN layout (not in any packed block). This is
   *  what a seam-shelved cluster tries to land near — see
   *  `relocateSeamShelves`. */
  mainAttach: { other: string; targetX: number } | null;
  /** The winning attachment's target, when `other` is instead a member
   *  of an earlier packed block. `blockIdx` is that block's index, so a
   *  cluster with no direct `mainAttach` of its own can still resolve a
   *  seam x by following the chain to a block that has one. */
  chainAttach: { blockIdx: number; targetX: number } | null;
}

// Union-find over block indices, with MAIN standing in for "the main
// layout". Two blocks join the same cluster when either of them has a
// relation to the other; a block that relates to a main-layout person
// joins MAIN's cluster. What we get out of it is the only question that
// matters for relocation: does this block have an edge to anything
// outside itself? If not, it can be moved anywhere without a single
// connector changing meaning.
const MAIN_CLUSTER = -1;

/**
 * Places every member of `allowed` that `positions` does not already
 * contain, by laying out each connected component with the normal
 * placement pipeline and translating the result into free space right of
 * the existing layout.
 *
 * MUTATES both `gen` and `positions`. `gen` entries for newly placed
 * people are REBASED from their final y (`finalY / ROW_H`), never
 * carried over from the component-local gen map — see the note on the
 * commit step for why the two are not interchangeable.
 *
 * Returns `{ placedCount: 0 }` without touching anything when there is
 * no leftover, which is the case for every fully-connected tree.
 */
export function placeLeftoverComponents(
  indexes: TreeIndexes,
  allowed: Set<string>,
  gen: Map<string, number>,
  positions: Map<string, { x: number; y: number }>,
  placement: PackingPlacement
): PackingResult {
  const leftover: string[] = [];
  for (const id of allowed) {
    if (!positions.has(id)) leftover.push(id);
  }
  if (leftover.length === 0) return EMPTY_RESULT;
  leftover.sort();

  // Defensive only. Termination is proven below (each pass places at
  // least the component's anchor, so the remainder strictly shrinks) —
  // `leftover.length` passes is therefore the exact worst case, one
  // component per pass. This used to be a flat 1000, which reads as
  // generous until you measure a real tree: the production graph (13k
  // people, everyone-mode) needs 1,167 passes, and since components are
  // processed largest-first, the ~294 people still queued at pass 1000
  // are exactly the small couples and singletons that were silently
  // diverted to the "no relations" grid, unconnected, despite having
  // real partners/parents elsewhere in the layout. Deriving the cap from
  // the input makes it a true never-fires backstop against a future
  // placer regression, which is what it always claimed to be. Anything
  // still queued when it does fire is diverted to the singleton grid, so
  // nobody is dropped either way.
  const maxPasses = leftover.length;

  // The main layout's occupied band. Captured ONCE, before anything is
  // packed, so it stays a stable reference: blocks that attach to the
  // main cone may legitimately extend above mainMinY, and the trailing
  // grid must still start at the original top.
  let mainMinY = Infinity;
  let mainMaxY = -Infinity;
  let mainMinX = Infinity;
  let mainMaxX = -Infinity;
  for (const p of positions.values()) {
    if (p.y < mainMinY) mainMinY = p.y;
    if (p.y > mainMaxY) mainMaxY = p.y;
    if (p.x < mainMinX) mainMinX = p.x;
    if (p.x > mainMaxX) mainMaxX = p.x;
  }
  let packCursor: number;
  if (positions.size === 0) {
    // Defensive: computePedigreeLayoutV3 guarantees the focal is placed,
    // so this is unreachable in the pipeline. Handle it anyway rather
    // than propagate Infinity into every coordinate.
    mainMinY = 0;
    mainMaxY = 0;
    mainMinX = 0;
    mainMaxX = 0;
    packCursor = 0;
  } else {
    packCursor = mainMaxX + COMPONENT_GAP_X;
  }

  // Neighbours of `id` within `allowed`, across all three relation
  // kinds. Undirected: this is what defines a "connected component" for
  // packing purposes, and a marriage connects two families just as much
  // as a parent link does.
  const neighbours = (id: string): string[] => {
    const out: string[] = [];
    for (const p of indexes.parentsOf.get(id) ?? []) {
      if (allowed.has(p)) out.push(p);
    }
    for (const c of indexes.childrenOf.get(id) ?? []) {
      if (allowed.has(c)) out.push(c);
    }
    for (const s of indexes.partnersOf.get(id) ?? []) {
      if (allowed.has(s)) out.push(s);
    }
    return out;
  };

  // Splits `ids` (assumed sorted) into connected components, following
  // only edges whose other end is also in `ids`. Each component is
  // returned sorted; components are ordered largest-first, ties broken
  // by smallest member id, so the output is deterministic and the big
  // recognisable families land nearest the main tree.
  const splitComponents = (ids: string[]): string[][] => {
    const pool = new Set(ids);
    const seen = new Set<string>();
    const comps: string[][] = [];
    for (const start of ids) {
      if (seen.has(start)) continue;
      seen.add(start);
      const comp: string[] = [];
      const stack: string[] = [start];
      while (stack.length) {
        const id = stack.pop()!;
        comp.push(id);
        for (const other of neighbours(id)) {
          if (!pool.has(other) || seen.has(other)) continue;
          seen.add(other);
          stack.push(other);
        }
      }
      comp.sort();
      comps.push(comp);
    }
    comps.sort((a, b) =>
      b.length !== a.length ? b.length - a.length : a[0] < b[0] ? -1 : 1
    );
    return comps;
  };

  // The anchor stands in for the focal person when we run the pipeline
  // on this component. Signed BFS from the component's smallest id
  // (parent = -1, child = +1, partner = 0, first visit wins) and take
  // the BOTTOM-most person: the pipeline's whole shape is "focal at the
  // bottom of an ancestor cone", so anchoring at the top would give the
  // component a one-person ancestor row and a fan of descendants, which
  // is not how a family tree is read.
  const pickAnchor = (comp: string[]): string => {
    const members = new Set(comp);
    const rel = new Map<string, number>([[comp[0], 0]]);
    const queue: string[] = [comp[0]];
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      const g = rel.get(id)!;
      for (const p of indexes.parentsOf.get(id) ?? []) {
        if (!members.has(p) || rel.has(p)) continue;
        rel.set(p, g - 1);
        queue.push(p);
      }
      for (const c of indexes.childrenOf.get(id) ?? []) {
        if (!members.has(c) || rel.has(c)) continue;
        rel.set(c, g + 1);
        queue.push(c);
      }
      for (const s of indexes.partnersOf.get(id) ?? []) {
        if (!members.has(s) || rel.has(s)) continue;
        rel.set(s, g);
        queue.push(s);
      }
    }
    // comp is sorted and the comparison is strict, so the smallest id
    // wins any tie.
    let best = comp[0];
    let bestG = rel.get(comp[0]) ?? 0;
    for (const id of comp) {
      const g = rel.get(id);
      if (g !== undefined && g > bestG) {
        best = id;
        bestG = g;
      }
    }
    return best;
  };

  // People with no relations at all go straight to the trailing grid.
  // Running the full pipeline on 3,000 one-person "components" would
  // cost 3,000 placer invocations to produce 3,000 cards at x=0,y=0.
  const gridIds: string[] = [];
  const initialComps: string[][] = [];
  for (const comp of splitComponents(leftover)) {
    if (comp.length === 1 && neighbours(comp[0]).length === 0) {
      gridIds.push(comp[0]);
    } else {
      initialComps.push(comp);
    }
  }

  // LIFO work stack. Seeded in reverse so the first pop is the largest
  // component; residuals are pushed back on so they are packed
  // immediately after (and therefore adjacent to) the block they split
  // off from.
  const stack: string[][] = [];
  for (let i = initialComps.length - 1; i >= 0; i--) {
    stack.push(initialComps[i]);
  }

  let placedCount = 0;
  let componentCount = 0;
  let passes = 0;
  let adjacentBlocks = 0;
  let stripFallbacks = 0;

  // Occupancy seeded with the main layout, so the very first block's
  // adjacency search already knows what it cannot land on. Every block
  // committed below (adjacency or strip alike) adds its own cards before
  // the next pass runs, so later components in the same marriage chain
  // see everything placed so far.
  const occupancy = new RowOccupancy();
  for (const p of positions.values()) {
    occupancy.addCard(p.x, p.y);
  }

  // Relocation bookkeeping — see the comment on MAIN_CLUSTER.
  const blocks: PackedBlock[] = [];
  const blockOf = new Map<string, number>();
  const dsuParent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    for (;;) {
      const p = dsuParent.get(root);
      if (p === undefined) {
        dsuParent.set(root, root);
        break;
      }
      if (p === root) break;
      root = p;
    }
    let cur = x;
    for (;;) {
      const p = dsuParent.get(cur) ?? cur;
      if (p === root) break;
      dsuParent.set(cur, root);
      cur = p;
    }
    return root;
  };
  // MAIN_CLUSTER always wins the root, otherwise the smaller index does,
  // so the resulting partition does not depend on union order.
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra === MAIN_CLUSTER) dsuParent.set(rb, ra);
    else if (rb === MAIN_CLUSTER) dsuParent.set(ra, rb);
    else if (ra < rb) dsuParent.set(rb, ra);
    else dsuParent.set(ra, rb);
  };

  // Second union-find, over the same block indices, that never joins
  // MAIN_CLUSTER. `find`/`union` above answer "is this cluster tied to
  // the main tree at all" — the question the free-cluster shelf pass
  // needs. `linkFind`/`linkUnion` answer a different question: "which
  // blocks have to move together". A block-to-block edge is unioned
  // into BOTH structures (see the commit step below); a block-to-main
  // edge is unioned into `find` only. The two therefore agree on
  // everything except where MAIN itself would have merged two
  // otherwise-unrelated blocks into one `find` cluster just because
  // both happen to touch the main tree — `relocateSeamShelves` needs
  // those kept apart, since they may want completely different seam
  // x's.
  const linkParent = new Map<number, number>();
  const linkFind = (x: number): number => {
    let root = x;
    for (;;) {
      const p = linkParent.get(root);
      if (p === undefined) {
        linkParent.set(root, root);
        break;
      }
      if (p === root) break;
      root = p;
    }
    let cur = x;
    for (;;) {
      const p = linkParent.get(cur) ?? cur;
      if (p === root) break;
      linkParent.set(cur, root);
      cur = p;
    }
    return root;
  };
  const linkUnion = (a: number, b: number): void => {
    const ra = linkFind(a);
    const rb = linkFind(b);
    if (ra === rb) return;
    if (ra < rb) linkParent.set(rb, ra);
    else linkParent.set(ra, rb);
  };

  while (stack.length > 0) {
    if (passes >= maxPasses) {
      // Cannot happen with the termination argument above, but if it
      // ever did, divert rather than drop: every person still queued
      // gets a card in the grid.
      for (const comp of stack) {
        for (const id of comp) gridIds.push(id);
      }
      stack.length = 0;
      break;
    }
    passes++;
    const comp = stack.pop()!;
    const compSet = new Set(comp);
    const anchor = pickAnchor(comp);

    // `anchor` is a member of `comp` by construction. This matters more
    // than it looks: assignGenerations falls back to the Kahn's-longest-
    // path variant when the focal is absent from `allowed`, and that
    // fallback iterates the ENTIRE person index (layering.ts:98, :126),
    // not the component — turning a per-component pass into O(comps ×
    // 13k).
    const localGen = assignGenerations(indexes, compSet, anchor);
    const { roles } = classifyLineage(indexes, anchor, compSet);
    let localPos =
      placement === "v5"
        ? placeV5(indexes, compSet, localGen, roles, anchor)
        : placeV4(indexes, compSet, localGen, roles, anchor);

    if (localPos.size === 0) {
      // TERMINATION GUARD. Both placers place the anchor unconditionally
      // once it is in `allowed` (they bail only on `!allowed.has(focal)`),
      // so this is unreachable. If a future placer change made it
      // reachable, an empty result would mean the residual equals the
      // component and this loop would never end. Force the anchor.
      localPos = new Map([
        [anchor, { x: 0, y: (localGen.get(anchor) ?? 0) * SLOT.ROW_H }],
      ]);
    }

    // Resolve overlaps INSIDE the block, before measuring it. The
    // pipeline's global resolveCollisions runs after us and pushes
    // colliding cards (and everything right of them in the row) to the
    // right; letting it fire across block boundaries would shear the
    // neighbouring block sideways. Doing it locally leaves the global
    // pass with nothing to do, which is also what the
    // "resolveCollisions is a no-op" canary in pipeline-v5.test.ts
    // asserts.
    const localCoupled = new Set<string>();
    for (const a of localPos.keys()) {
      for (const b of indexes.partnersOf.get(a) ?? []) {
        if (!localPos.has(b)) continue;
        localCoupled.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
    }
    resolveCollisions(localPos, localCoupled);

    let bMinX = Infinity;
    let bMaxX = -Infinity;
    let bMinY = Infinity;
    for (const p of localPos.values()) {
      if (p.x < bMinX) bMinX = p.x;
      if (p.x > bMaxX) bMaxX = p.x;
      if (p.y < bMinY) bMinY = p.y;
    }

    // Vertical alignment. Offsets are computed in Y-SPACE, from actual
    // placed coordinates — NOT by adding a generation offset. `y ===
    // gen * ROW_H` does not hold in general: an absorbed spouse is
    // placed at their blood partner's row y regardless of their own gen
    // (placement-descendants-v5.ts:444-450). Deriving dy from gens would
    // put such a block a row off. See betterAttachment for how a winner
    // is chosen when a block ties to the main tree in several places.
    let attachment: Attachment | null = null;
    // Every already-placed thing this block touches, not just the one it
    // aligns to. Alignment picks a single winner; cluster membership has
    // to see all of them, or a block tied to both the main tree and an
    // earlier free block would be recorded as belonging only to the main
    // tree and the free block would be relocated out from under a real
    // connector.
    const owners = new Set<number>();
    for (const [m, lp] of localPos) {
      for (const kind of ATTACH_KINDS) {
        for (const other of kind.of(indexes).get(m) ?? []) {
          const pos = positions.get(other);
          if (!pos) continue;
          owners.add(blockOf.get(other) ?? MAIN_CLUSTER);
          const cand: Attachment = {
            rank: kind.rank,
            member: m,
            other,
            dy: pos.y + kind.rowDelta - lp.y,
            targetX: kind.targetX(pos.x),
          };
          if (attachment === null || betterAttachment(cand, attachment)) {
            attachment = cand;
          }
        }
      }
    }
    // Which of the two seam-shelf hints (see PackedBlock) the winning
    // attachment gives us, if any: a direct tie to the main layout, or
    // a tie to a block committed earlier this pass. `blockOf` has no
    // entry for a main-layout person (only packed-block members are
    // added to it below), so its absence is exactly the "this is main"
    // signal.
    let mainAttach: PackedBlock["mainAttach"] = null;
    let chainAttach: PackedBlock["chainAttach"] = null;
    if (attachment !== null) {
      const ownerBlockIdx = blockOf.get(attachment.other);
      if (ownerBlockIdx === undefined) {
        mainAttach = { other: attachment.other, targetX: attachment.targetX };
      } else {
        chainAttach = { blockIdx: ownerBlockIdx, targetX: attachment.targetX };
      }
    }

    // Nothing to align to (a genuinely disconnected branch) — top-align
    // with the main layout so the whole canvas reads as one band.
    const dy = attachment !== null ? attachment.dy : mainMinY - bMinY;

    // Horizontal placement. When there's an attachment, try to land the
    // block right next to it — same column as a parent/child, one slot
    // right of a partner — so the connector is short enough for
    // edge-routing's distance guards (partner-thin/cross-gen suppress
    // past 2 slots, couple past 6) to actually draw it. Only fall back
    // to the far strip when every slot within the search radius is
    // already taken.
    let dx: number;
    let placedInStrip: boolean;
    if (attachment !== null) {
      const desiredDx = attachment.targetX - localPos.get(attachment.member)!.x;
      const found = findNearestFreeDx(localPos, dy, desiredDx, occupancy);
      if (found !== null) {
        dx = found;
        placedInStrip = false;
        adjacentBlocks++;
      } else {
        dx = packCursor - bMinX;
        placedInStrip = true;
        stripFallbacks++;
      }
    } else {
      dx = packCursor - bMinX;
      placedInStrip = true;
    }

    const block: PackedBlock = {
      ids: [],
      minX: Infinity,
      maxX: -Infinity,
      minY: Infinity,
      maxY: -Infinity,
      gapAfter: bMaxX === bMinX ? SINGLE_CARD_GAP_X : COMPONENT_GAP_X,
      placedInStrip,
      mainAttach,
      chainAttach,
    };
    for (const [id, lp] of localPos) {
      const y = lp.y + dy;
      const x = lp.x + dx;
      positions.set(id, { x, y });
      // Rebase the generation from the FINAL y. The component-local gen
      // is relative to the component's own anchor and means nothing in
      // the merged layout; y is the single source of truth, and every y
      // in play is an exact ROW_H multiple (both placers derive y from
      // gen * ROW_H, and absorbed spouses inherit another card's y), so
      // this divides evenly. Math.round is belt-and-braces.
      gen.set(id, Math.round(y / SLOT.ROW_H));
      placedCount++;
      block.ids.push(id);
      occupancy.addCard(x, y);
      if (x < block.minX) block.minX = x;
      if (x > block.maxX) block.maxX = x;
      if (y < block.minY) block.minY = y;
      if (y > block.maxY) block.maxY = y;
    }
    block.ids.sort();
    const blockIdx = blocks.length;
    blocks.push(block);
    for (const id of block.ids) blockOf.set(id, blockIdx);
    if (owners.size === 0) {
      // Roots its own cluster: nothing placed so far relates to it.
      find(blockIdx);
    } else {
      for (const o of owners) union(blockIdx, o);
    }
    // Mirror every block-to-block owner edge into `linkFind`/`linkUnion`
    // (never MAIN_CLUSTER — see the comment above their declaration).
    // Always touch `linkFind(blockIdx)` even with no such owners, so an
    // isolated block still roots its own singleton blockLink cluster
    // rather than being absent from the structure entirely.
    linkFind(blockIdx);
    for (const o of owners) {
      if (o !== MAIN_CLUSTER) linkUnion(blockIdx, o);
    }
    componentCount++;

    if (placedInStrip) {
      const blockW = bMaxX - bMinX + SLOT.SLOT_W;
      packCursor += blockW + block.gapAfter;
    } else if (block.maxX + SLOT.SLOT_W > packCursor) {
      // The adjacency slot landed at or past the strip cursor — bump it
      // so a later strip commit (or this block's own residual) cannot
      // land on top of what's now here.
      packCursor = block.maxX + SLOT.SLOT_W + COMPONENT_GAP_X;
    }

    // Residual. The classifier provably misses whole classes of people
    // each pass — a spouse's own blood relatives, and any spouse-of-a-
    // spouse chain beyond the single hop it makes (lineage-roles.ts:
    // 97-106) — so a component of a marriage chain A–B–C–D–E resolves
    // over ⌈k/2⌉ passes, not one. Re-split AGAINST THE UPDATED
    // `positions`: what is left may now be several independent pieces,
    // and each of them may now have an attachment that did not exist
    // before this commit.
    //
    // TERMINATION: `localPos` always contains the anchor (guarded
    // above), so the residual is strictly smaller than the component.
    // Every pass therefore shrinks the total remaining work by at least
    // one person, and the loop is bounded by |leftover|.
    const residual = comp.filter((id) => !localPos.has(id));
    if (residual.length > 0) {
      const subComps = splitComponents(residual);
      for (let i = subComps.length - 1; i >= 0; i--) {
        stack.push(subComps[i]);
      }
    }
  }

  // ── Relocation: shelves instead of one endless strip ──────────────
  //
  // The sequential loop above committed every block to ONE row to the
  // right of the main tree, because at commit time it cannot know
  // whether a later block will attach to this one. On a tree shaped like
  // Julian's — 972 people reachable from the focal, twelve thousand
  // not — that row runs to millions of pixels beside a four-thousand
  // pixel band. No viewport can fit 500:1, so "Passend maken" fell back
  // to fitting the height and showed a stripe of specks. Wrapping the
  // row into shelves is what makes "show me everyone" a thing the
  // screen can actually do.
  //
  // It only happens when the strip is genuinely unfittable. A tree with
  // three in-law blocks beside it reads BETTER as a strip: each block
  // sits at the row of the person it married into, close enough that you
  // can follow the connector by eye. That alignment is worth keeping,
  // and it is only worth losing once the blocks are so far away that
  // nobody can see both ends of the connector anyway.
  const layoutBounds = () => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of positions.values()) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, maxX, minY, maxY };
  };

  let shelvedClusters = 0;
  let shelfRows = 0;
  let gridTop: number | null = null;
  let gridLeft = packCursor;
  let gridCols: number | null = null;

  const strip = layoutBounds();
  const stripW = strip.maxX - strip.minX + SLOT.SLOT_W;
  const stripH = strip.maxY - strip.minY + SLOT.ROW_H;

  // Shared by both relocation passes below, computed ONCE from the
  // pre-relocation strip — see the header comment above `layoutBounds`
  // for why shelving only happens once the strip is genuinely
  // unfittable. Sharing it (rather than each pass recomputing its own)
  // is what keeps every pre-existing fixture byte-identical: their
  // strips are all far below SHELF_MIN_W, so neither pass ever fires.
  const shelvingTriggered =
    blocks.length > 0 &&
    stripW > SHELF_MIN_W &&
    stripW > stripH * SHELF_TRIGGER_ASPECT;
  const mainRoot = find(MAIN_CLUSTER);

  // Seam shelves: main-tied blockLink clusters that got stranded in the
  // strip because their adjacency search failed (or a chain of such
  // blocks). See `relocateSeamShelves` for why this needs its own pass
  // rather than joining the free-cluster one below: a main-tied block's
  // seam x has to come from the specific card it attaches to, not from
  // wherever bin-packing happens to put it.
  let seamShelvedClusters = 0;
  let seamShelfRows = 0;
  let seamShelfBottom: number | null = null;
  if (shelvingTriggered) {
    const seamResult = relocateSeamShelves({
      blocks,
      linkFind,
      mainFind: find,
      mainRoot,
      mainMinX,
      mainMaxX,
      mainMinY,
      mainMaxY,
      positions,
      gen,
    });
    seamShelvedClusters = seamResult.shelvedClusters;
    seamShelfRows = seamResult.shelfRows;
    seamShelfBottom = seamResult.shelfBottom;
  }

  if (shelvingTriggered) {
    // Shelf items. A free cluster — one with no relation to anything
    // outside itself, per the union-find partition — moves as a single
    // rigid body: translating it cannot change what one connector means,
    // because it is the same family drawn somewhere else on the page.
    // Main-tied blocks are handled above, by `relocateSeamShelves`, or
    // not at all: a block whose bbox isn't fully clear of the strip (an
    // adjacency-placed in-law, still touching the main band) has
    // nowhere else it could legitimately be, and stays exactly where
    // the sequential loop put it.
    interface ShelfItem {
      blockIdx: number[];
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }
    const bboxOf = (idx: number[]): ShelfItem => {
      const it: ShelfItem = {
        blockIdx: idx,
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
      };
      for (const i of idx) {
        const b = blocks[i];
        if (b.minX < it.minX) it.minX = b.minX;
        if (b.maxX > it.maxX) it.maxX = b.maxX;
        if (b.minY < it.minY) it.minY = b.minY;
        if (b.maxY > it.maxY) it.maxY = b.maxY;
      }
      return it;
    };

    const freeOf = new Map<number, number[]>();
    for (let i = 0; i < blocks.length; i++) {
      const root = find(i);
      if (root === mainRoot) continue;
      const list = freeOf.get(root);
      if (list) list.push(i);
      else freeOf.set(root, [i]);
    }
    // Everything about to move to a shelf, so the shelf base below can
    // be computed from what's actually staying put.
    const shelvedIds = new Set<string>();
    for (const list of freeOf.values()) {
      for (const i of list) {
        for (const id of blocks[i].ids) shelvedIds.add(id);
      }
    }
    const freeItems: ShelfItem[] = [];
    for (const list of freeOf.values()) {
      list.sort((a, b) => a - b);
      freeItems.push(bboxOf(list));
    }
    // Tallest first (first-fit-decreasing-height) so shelves are filled
    // by items of similar height and little vertical space is wasted.
    // Ties break on the lowest block index — commit order, hence
    // deterministic for a given input.
    freeItems.sort((a, b) => {
      const ha = a.maxY - a.minY;
      const hb = b.maxY - b.minY;
      if (ha !== hb) return hb - ha;
      return a.blockIdx[0] - b.blockIdx[0];
    });
    const items = freeItems;

    // The main layout keeps its place; everything packed goes below it.
    const mainW = mainMaxX === -Infinity ? 0 : mainMaxX - mainMinX + SLOT.SLOT_W;
    const mainH = mainMaxY - mainMinY + SLOT.ROW_H;

    // Target width: the width at which the FINISHED layout — main tree
    // plus shelves — comes closest to screen-shaped. Item areas include
    // the gaps each one reserves, because on a set of small blocks the
    // gaps ARE most of the space, and ignoring them yields a target so
    // narrow that every block gets a shelf to itself.
    //
    // mainW is a floor rather than a target: when the main tree is
    // already wider than the ideal (a deep ahnentafel is thousands of
    // slots across), shelves narrower than it would only add height for
    // nothing.
    let totalArea = mainW * mainH;
    for (const it of items) {
      totalArea +=
        (it.maxX - it.minX + SLOT.SLOT_W + COMPONENT_GAP_X) *
        (it.maxY - it.minY + SLOT.ROW_H + SLOT.ROW_H * SHELF_GAP_ROWS);
    }
    const targetW = Math.max(mainW, Math.sqrt(totalArea * SHELF_ASPECT));

    // Every offset below is an exact ROW_H multiple and every y already
    // is one (see the gen-rebase note above), so the `gen = y / ROW_H`
    // rebase after each translation stays exact.
    const left = mainMinX === Infinity ? 0 : mainMinX;
    // Base the shelf band on everything staying put, not just the
    // original main layout: a main-tied block's adjacency search can
    // legitimately land it below mainMaxY (e.g. an in-law's own
    // descendants, several rows deep), and starting shelves at mainMaxY
    // would overlap it.
    let remainMaxY = -Infinity;
    for (const [id, p] of positions) {
      if (shelvedIds.has(id)) continue;
      if (p.y > remainMaxY) remainMaxY = p.y;
    }
    if (remainMaxY === -Infinity) remainMaxY = mainMaxY;
    let shelfY = remainMaxY + SLOT.ROW_H * SHELF_GAP_ROWS;
    let shelfH = 0;
    let x = left;
    shelfRows = items.length > 0 ? 1 : 0;
    for (const it of items) {
      const w = it.maxX - it.minX + SLOT.SLOT_W;
      const h = it.maxY - it.minY + SLOT.ROW_H;
      if (x > left && x + w > left + targetW) {
        shelfY += shelfH + SLOT.ROW_H * SHELF_GAP_ROWS;
        shelfH = 0;
        x = left;
        shelfRows++;
      }
      const cdx = x - it.minX;
      const cdy = Math.round((shelfY - it.minY) / SLOT.ROW_H) * SLOT.ROW_H;
      for (const i of it.blockIdx) {
        for (const id of blocks[i].ids) {
          const p = positions.get(id)!;
          const ny = p.y + cdy;
          positions.set(id, { x: p.x + cdx, y: ny });
          gen.set(id, Math.round(ny / SLOT.ROW_H));
        }
      }
      x += w + COMPONENT_GAP_X;
      if (h > shelfH) shelfH = h;
      shelvedClusters++;
    }

    // The trailing grid continues the shelf block at the same width
    // rather than extending a strip that no longer exists.
    gridTop = shelfY + shelfH + SLOT.ROW_H * SHELF_GAP_ROWS;
    gridLeft = left;
    gridCols = Math.max(1, Math.floor(targetW / SLOT.SLOT_W));
  }

  // Trailing grid for people with no relations at all.
  //
  // Two shapes. When nothing was shelved the grid still flows to the
  // right of the strip, and its column count is chosen so it NEVER grows
  // taller than the main layout's row band — fitToScreen's giant-width
  // fallback fits on height, which only works while height is bounded.
  // When shelving DID happen the fit is honest again (the whole layout
  // is roughly screen-shaped), so the grid simply continues the shelf
  // block at the same width.
  let gridCount = 0;
  if (gridIds.length > 0) {
    gridIds.sort();
    const rowCount = Math.max(
      1,
      Math.round((mainMaxY - mainMinY) / SLOT.ROW_H) + 1
    );
    const cols =
      gridCols ??
      Math.max(
        8,
        Math.ceil(Math.sqrt(gridIds.length)),
        Math.ceil(gridIds.length / rowCount)
      );
    // `gridTop` covers the free-cluster shelf's own bottom, but that
    // pass places nothing when every stranded block turned out to be
    // main-tied (seam-shelved above, not free) — `shelfY`/`shelfH` then
    // never advance past their pre-loop seed. Clear the seam shelves
    // explicitly rather than relying on that seed value being correct
    // for a case it wasn't computed for.
    let top = gridTop ?? mainMinY;
    if (seamShelfBottom !== null) {
      top = Math.max(top, seamShelfBottom + SLOT.ROW_H * SHELF_GAP_ROWS);
    }
    let k = 0;
    for (const id of gridIds) {
      if (positions.has(id)) continue;
      const x = gridLeft + (k % cols) * SLOT.SLOT_W;
      const y = top + Math.floor(k / cols) * SLOT.ROW_H;
      positions.set(id, { x, y });
      gen.set(id, Math.round(y / SLOT.ROW_H));
      placedCount++;
      gridCount++;
      k++;
    }
  }

  return {
    placedCount,
    componentCount,
    gridCount,
    passes,
    shelvedClusters,
    shelfRows: shelvedClusters > 0 ? shelfRows : 0,
    adjacentBlocks,
    stripFallbacks,
    seamShelvedClusters,
    seamShelfRows: seamShelvedClusters > 0 ? seamShelfRows : 0,
  };
}

// ── Seam shelves ───────────────────────────────────────────────────
//
// The free-cluster shelf pass above only ever moves a block with NO tie
// to the main layout — by design, since translating a block that DOES
// attach to a specific card would sever the very adjacency the search
// above worked to create. But that leaves a real gap: a block CAN be
// main-tied and still have failed the adjacency search (a dense
// neighbourhood, `MAX_PACK_SEARCH_STEPS` exhausted) and fallen back to
// `packCursor`. On Julian's real tree that is the common case, not the
// exception — ~11,300 of ~11,900 leftover people fall into the strip
// this way, which is what stretches it to 1.39M px beside a 4k-tall
// main band.
//
// This pass targets exactly that gap: main-tied blockLink clusters
// whose every member landed in the strip (never touching the main
// band's x-range at all — see `stripStart` below). It moves them onto
// shelf rows the same way the free pass does, EXCEPT the target x for
// each cluster is not a bin-packing left-to-right position but the
// column of the specific person it married into (`mainAttach`), or,
// failing that, the column of whatever block IT attached to
// (`chainAttach`, resolved by scanning the same blockLink cluster —
// blockLink connectivity is a superset of nothing else, so a cluster
// with no direct main tie of its own but reachable from one always has
// a member carrying the right chain). The result keeps the "married in
// beside the person they married" story shelving intends, instead of
// scattering every in-law family across the shelf wherever it happens
// to fit best.
//
// Blocks that stayed in the strip WITHOUT being main-tied never reach
// here (`blocks.length > 0` alone doesn't imply this pass runs on all
// of them) — those are free clusters, handled by the pass below. And a
// main-tied block whose bbox is NOT fully clear of the strip (it landed
// via the adjacency search, still touching or overlapping the main
// band) is left exactly where it is: it already has the adjacency this
// whole file exists to produce.
interface SeamShelfParams {
  blocks: PackedBlock[];
  /** The blockLink union-find's `find`, from the caller — this
   *  function never constructs its own, so a cluster's connectivity is
   *  always the SAME partition the sequential loop built. */
  linkFind: (i: number) => number;
  /** The MAIN-DSU's `find` — answers "is this cluster main-tied". */
  mainFind: (i: number) => number;
  mainRoot: number;
  mainMinX: number;
  mainMaxX: number;
  mainMinY: number;
  mainMaxY: number;
  positions: Map<string, { x: number; y: number }>;
  gen: Map<string, number>;
}

export interface SeamShelfResult {
  shelvedClusters: number;
  shelfRows: number;
  /** Bottom y of the lowest seam shelf row, or null when nothing moved.
   *  Lets the caller clear this band even when the free-cluster pass
   *  that runs after this one places nothing of its own. */
  shelfBottom: number | null;
}

export function relocateSeamShelves(params: SeamShelfParams): SeamShelfResult {
  const {
    blocks,
    linkFind,
    mainFind,
    mainRoot,
    mainMinX,
    mainMaxX,
    mainMinY,
    mainMaxY,
    positions,
    gen,
  } = params;

  const NONE: SeamShelfResult = {
    shelvedClusters: 0,
    shelfRows: 0,
    shelfBottom: null,
  };
  if (blocks.length === 0 || mainMinX === Infinity) return NONE;

  // A block's bbox has to clear this to be eligible — see the header
  // comment. Same boundary the sequential loop's strip fallback itself
  // commits the FIRST strip block to (`packCursor` starts here), so
  // "fully right of stripStart" is exactly "never touched the main
  // band's x-range".
  const stripStart = mainMaxX + COMPONENT_GAP_X;

  // Group blocks by blockLink root — "which blocks move together",
  // independent of whichever one happens to carry the main tie.
  const groups = new Map<number, number[]>();
  for (let i = 0; i < blocks.length; i++) {
    const root = linkFind(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }

  interface SeamCluster {
    blockIdx: number[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    w: number;
    h: number;
    seamX: number;
  }
  const eligible: SeamCluster[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a - b);
    // Every block in a blockLink cluster shares one MAIN-DSU root too —
    // block-to-block owner edges are unioned into BOTH structures (see
    // the commit-step comment above `linkFind`'s declaration) — so
    // checking one member answers it for the whole cluster.
    if (mainFind(list[0]) !== mainRoot) continue;
    let allRightOfSeam = true;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const i of list) {
      const b = blocks[i];
      if (b.minX < stripStart) {
        allRightOfSeam = false;
        break;
      }
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    if (!allRightOfSeam) continue;
    eligible.push({
      blockIdx: list,
      minX,
      maxX,
      minY,
      maxY,
      w: maxX - minX + SLOT.SLOT_W,
      h: maxY - minY + SLOT.ROW_H,
      seamX: 0, // resolved below, once the band (and its fallback center) exist
    });
  }
  if (eligible.length === 0) return NONE;

  // Ids about to move, so the shelf base can be computed from what's
  // actually staying put — mirrors the free-cluster pass's
  // `shelvedIds`/`remainMaxY` below it.
  const relocatingIds = new Set<string>();
  for (const c of eligible) {
    for (const i of c.blockIdx) {
      for (const id of blocks[i].ids) relocatingIds.add(id);
    }
  }
  let remainMaxY = -Infinity;
  for (const [id, p] of positions) {
    if (relocatingIds.has(id)) continue;
    if (p.y > remainMaxY) remainMaxY = p.y;
  }
  if (remainMaxY === -Infinity) remainMaxY = mainMaxY;
  const overflowTop = remainMaxY + SLOT.ROW_H * SHELF_GAP_ROWS;

  // Band, same target-aspect idea as the free-cluster pass: a footprint
  // for the seam-shelved clusters sized from their own total area (they
  // may share the canvas with a second, independently-sized free-shelf
  // band placed below this one).
  const mainW = mainMaxX === -Infinity ? 0 : mainMaxX - mainMinX + SLOT.SLOT_W;
  const mainH = mainMaxY - mainMinY + SLOT.ROW_H;
  let totalArea = mainW * mainH;
  for (const c of eligible) {
    totalArea += (c.w + COMPONENT_GAP_X) * (c.h + SLOT.ROW_H * SHELF_GAP_ROWS);
  }
  const bandLeft = mainMinX;
  const bandWidth = Math.max(mainW, Math.sqrt(totalArea * SHELF_ASPECT));
  // Snapped to the half-slot grid: it becomes a cluster's seam x when
  // no attachment resolves, and every seam x must keep cards on-grid.
  const bandCenter =
    bandLeft + Math.round(bandWidth / 2 / HALF_SLOT) * HALF_SLOT;

  // Seam x per cluster: the nearest direct main attach among its
  // members; failing that, the nearest chain attach (a tie to a block
  // that itself ties into this same cluster some other way); failing
  // that — a cluster reachable from main only through owner relations
  // that never won their block's tie-break, which the termination
  // argument on `placeLeftoverComponents` rules out for anything that
  // actually got here — the band center. Ties break on the lowest
  // member block index, so the choice depends only on committed block
  // order, never on Map/Set iteration.
  for (const c of eligible) {
    let best: { x: number; blockIdx: number } | null = null;
    for (const i of c.blockIdx) {
      const ma = blocks[i].mainAttach;
      if (ma === null) continue;
      if (
        best === null ||
        ma.targetX < best.x ||
        (ma.targetX === best.x && i < best.blockIdx)
      ) {
        best = { x: ma.targetX, blockIdx: i };
      }
    }
    if (best === null) {
      for (const i of c.blockIdx) {
        const ca = blocks[i].chainAttach;
        if (ca === null) continue;
        if (
          best === null ||
          ca.targetX < best.x ||
          (ca.targetX === best.x && i < best.blockIdx)
        ) {
          best = { x: ca.targetX, blockIdx: i };
        }
      }
    }
    c.seamX = best !== null ? best.x : bandCenter;
  }
  const clampToBand = (x: number, w: number): number => {
    // Snap the upper bound onto the half-slot grid: `bandWidth` is a
    // sqrt, so `bandLeft + bandWidth - w` is generally not a multiple
    // of 130 — clamping against it raw would knock a band-edge cluster
    // (and every card in it) off the slot grid the whole file assumes.
    // `x` and `bandLeft` are already on the grid, so with a snapped
    // bound the result always is too.
    const hiRaw = Math.max(bandLeft, bandLeft + bandWidth - w);
    const hi = bandLeft + Math.floor((hiRaw - bandLeft) / HALF_SLOT) * HALF_SLOT;
    return Math.min(Math.max(x, bandLeft), hi);
  };

  // Per-row interval search: same right-first half-slot stepping as
  // `findNearestFreeDx`, but against a sorted list of [start, end)
  // cluster spans already committed to this row rather than a
  // RowOccupancy card grid — these rows are empty except earlier seam
  // clusters, so a full occupancy scan would be pure overhead.
  const rowFits = (
    intervals: Array<{ start: number; end: number }>,
    x: number,
    w: number
  ): boolean => {
    let lo = 0;
    let hi = intervals.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (intervals[mid].start < x) lo = mid + 1;
      else hi = mid;
    }
    if (lo < intervals.length && x + w + COMPONENT_GAP_X > intervals[lo].start) {
      return false;
    }
    if (lo > 0 && intervals[lo - 1].end + COMPONENT_GAP_X > x) return false;
    return true;
  };
  const rowInsert = (
    intervals: Array<{ start: number; end: number }>,
    x: number,
    w: number
  ): void => {
    let lo = 0;
    let hi = intervals.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (intervals[mid].start < x) lo = mid + 1;
      else hi = mid;
    }
    intervals.splice(lo, 0, { start: x, end: x + w });
  };
  const findRowX = (
    intervals: Array<{ start: number; end: number }>,
    desiredX: number,
    w: number
  ): number | null => {
    if (rowFits(intervals, desiredX, w)) return desiredX;
    for (let step = 1; step <= MAX_PACK_SEARCH_STEPS; step++) {
      const right = desiredX + step * HALF_SLOT;
      if (rowFits(intervals, right, w)) return right;
      const left = desiredX - step * HALF_SLOT;
      if (rowFits(intervals, left, w)) return left;
    }
    return null;
  };

  // First-fit-decreasing-height. Processing tallest-first guarantees
  // any row a later (shorter) cluster reuses is already tall enough for
  // it — no row's height ever needs to grow after a cluster has been
  // placed relative to it, which is what makes fixed row tops safe
  // below. Ties break on the lowest member block index.
  eligible.sort((a, b) => b.h - a.h || a.blockIdx[0] - b.blockIdx[0]);

  interface ShelfRow {
    top: number;
    height: number;
    intervals: Array<{ start: number; end: number }>;
  }
  const rows: ShelfRow[] = [];
  let shelvedClusters = 0;

  for (const c of eligible) {
    const desiredX = clampToBand(c.seamX, c.w);
    let target: { row: ShelfRow; x: number } | null = null;
    for (const row of rows) {
      if (c.h > row.height) continue;
      const x = findRowX(row.intervals, desiredX, c.w);
      if (x !== null) {
        target = { row, x };
        break;
      }
    }
    if (target === null) {
      // Row tops are exact ROW_H multiples: `overflowTop` is built from
      // `remainMaxY` (always a ROW_H multiple — every y in the layout
      // is) plus a ROW_H-multiple gap, and every row after it adds only
      // ROW_H-multiple heights and gaps.
      const top =
        rows.length === 0
          ? overflowTop
          : rows[rows.length - 1].top +
            rows[rows.length - 1].height +
            SLOT.ROW_H * SHELF_GAP_ROWS;
      const row: ShelfRow = { top, height: c.h, intervals: [] };
      rows.push(row);
      target = { row, x: desiredX };
    }
    rowInsert(target.row.intervals, target.x, c.w);

    const dx = target.x - c.minX;
    const dy = Math.round((target.row.top - c.minY) / SLOT.ROW_H) * SLOT.ROW_H;
    for (const i of c.blockIdx) {
      const b = blocks[i];
      for (const id of b.ids) {
        const p = positions.get(id)!;
        const ny = p.y + dy;
        positions.set(id, { x: p.x + dx, y: ny });
        gen.set(id, Math.round(ny / SLOT.ROW_H));
      }
      // Keep the block record truthful post-move: the free-cluster pass
      // that runs after this one, and anything downstream that reads
      // `blocks[i]` directly rather than `positions`, must see where
      // this block actually ended up.
      b.minX += dx;
      b.maxX += dx;
      b.minY += dy;
      b.maxY += dy;
    }
    shelvedClusters++;
  }

  let shelfBottom: number | null = null;
  for (const row of rows) {
    const bottom = row.top + row.height;
    if (shelfBottom === null || bottom > shelfBottom) shelfBottom = bottom;
  }

  return { shelvedClusters, shelfRows: rows.length, shelfBottom };
}
