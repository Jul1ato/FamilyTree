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

// Defensive only. Termination is proven below (each pass places at
// least the component's anchor, so the remainder strictly shrinks), but
// an unbounded `while` over graph data we do not control is not
// something to ship on faith. Anything still queued at the cap is
// diverted to the singleton grid, so nobody is dropped either way.
const MAX_PASSES = 1000;

// Fed to `routeEdges` as `maxCoupleSpanX` when this pass placed
// anything. See the header comment in edge-routing.ts: a couple whose
// two halves land in different blocks would otherwise draw a horizontal
// line hundreds of thousands of pixels long, straight through every card
// in the row. 6 slots is far wider than any legitimate couple connector
// (couples are adjacent slots; the widest same-row partner edge in the
// fixture suite is under 2 slots) and far narrower than any cross-block
// span (min COMPONENT_GAP_X + a block = 4+ slots).
export const FAR_COUPLE_SPAN_X = SLOT.SLOT_W * 6;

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
}

const ATTACH_KINDS: Array<{
  rank: 0 | 1;
  rowDelta: number;
  of: (ix: TreeIndexes) => Map<string, string[]>;
}> = [
  { rank: 0, rowDelta: SLOT.ROW_H, of: (ix) => ix.parentsOf },
  { rank: 0, rowDelta: -SLOT.ROW_H, of: (ix) => ix.childrenOf },
  { rank: 1, rowDelta: 0, of: (ix) => ix.partnersOf },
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
}

const EMPTY_RESULT: PackingResult = {
  placedCount: 0,
  componentCount: 0,
  gridCount: 0,
  passes: 0,
};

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

  // The main layout's occupied band. Captured ONCE, before anything is
  // packed, so it stays a stable reference: blocks that attach to the
  // main cone may legitimately extend above mainMinY, and the trailing
  // grid must still start at the original top.
  let mainMinY = Infinity;
  let mainMaxY = -Infinity;
  let mainMaxX = -Infinity;
  for (const p of positions.values()) {
    if (p.y < mainMinY) mainMinY = p.y;
    if (p.y > mainMaxY) mainMaxY = p.y;
    if (p.x > mainMaxX) mainMaxX = p.x;
  }
  let packCursor: number;
  if (positions.size === 0) {
    // Defensive: computePedigreeLayoutV3 guarantees the focal is placed,
    // so this is unreachable in the pipeline. Handle it anyway rather
    // than propagate Infinity into every coordinate.
    mainMinY = 0;
    mainMaxY = 0;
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

  while (stack.length > 0) {
    if (passes >= MAX_PASSES) {
      // Cannot happen with the termination argument below, but if it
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
    for (const [m, lp] of localPos) {
      for (const kind of ATTACH_KINDS) {
        for (const other of kind.of(indexes).get(m) ?? []) {
          const pos = positions.get(other);
          if (!pos) continue;
          const cand: Attachment = {
            rank: kind.rank,
            member: m,
            other,
            dy: pos.y + kind.rowDelta - lp.y,
          };
          if (attachment === null || betterAttachment(cand, attachment)) {
            attachment = cand;
          }
        }
      }
    }
    // Nothing to align to (a genuinely disconnected branch) — top-align
    // with the main layout so the whole canvas reads as one band.
    const dy = attachment !== null ? attachment.dy : mainMinY - bMinY;
    const dx = packCursor - bMinX;

    for (const [id, lp] of localPos) {
      const y = lp.y + dy;
      positions.set(id, { x: lp.x + dx, y });
      // Rebase the generation from the FINAL y. The component-local gen
      // is relative to the component's own anchor and means nothing in
      // the merged layout; y is the single source of truth, and every y
      // in play is an exact ROW_H multiple (both placers derive y from
      // gen * ROW_H, and absorbed spouses inherit another card's y), so
      // this divides evenly. Math.round is belt-and-braces.
      gen.set(id, Math.round(y / SLOT.ROW_H));
      placedCount++;
    }
    componentCount++;

    const blockW = bMaxX - bMinX + SLOT.SLOT_W;
    packCursor +=
      blockW + (bMaxX === bMinX ? SINGLE_CARD_GAP_X : COMPONENT_GAP_X);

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

  // Trailing grid for people with no relations at all.
  //
  // The column count is chosen so the grid NEVER grows taller than the
  // main layout's row band. fitToScreen has a giant-width fallback that
  // fits on height instead of width, explicitly because "generations
  // (height) are always bounded" (FamilyTreeViewerV6.tsx). A tall column
  // of orphans here would break that assumption and make fit-to-screen
  // useless.
  let gridCount = 0;
  if (gridIds.length > 0) {
    gridIds.sort();
    const rowCount = Math.max(
      1,
      Math.round((mainMaxY - mainMinY) / SLOT.ROW_H) + 1
    );
    const cols = Math.max(
      8,
      Math.ceil(Math.sqrt(gridIds.length)),
      Math.ceil(gridIds.length / rowCount)
    );
    let k = 0;
    for (const id of gridIds) {
      if (positions.has(id)) continue;
      const x = packCursor + (k % cols) * SLOT.SLOT_W;
      const y = mainMinY + Math.floor(k / cols) * SLOT.ROW_H;
      positions.set(id, { x, y });
      gen.set(id, Math.round(y / SLOT.ROW_H));
      placedCount++;
      gridCount++;
      k++;
    }
  }

  return { placedCount, componentCount, gridCount, passes };
}
