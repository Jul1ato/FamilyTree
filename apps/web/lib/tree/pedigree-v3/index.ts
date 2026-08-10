import type { TreeIndexes } from "../indexes";
import { assignGenerations } from "./layering";
export { assignGenerations };
import { classifyLineage } from "./lineage-roles";
import { placeV4 } from "./placement-v4";
import { placeV5 } from "./placement-v5";
import { routeEdges, type RoutedEdge } from "./edge-routing";
import { resolveCollisions } from "./collision-resolution";
import { lintLayout, type LintReport } from "./layout-lint";
import {
  placeLeftoverComponents,
  resolvePacking,
  FAR_COUPLE_SPAN_X,
  type PackingMode,
} from "./component-packing";

export { lintLayout, type LintReport };

export { SLOT } from "./types";
export type { LineageRole, Side } from "./types";
export type { RoutedEdge, EdgeKind } from "./edge-routing";
export { resolvePacking, type PackingMode } from "./component-packing";

// Filter modes.
// "production" replicates the framework wrapper's three-pass BFS
// (apps/web/lib/tree/layout.ts) bounded by gensUp/gensDown — the same
// shape the production tree page uses, but unconstrained by calcTree's
// reachability cap.
// "branch" is the only mode with no upward component at all: the focal
// couple and everything below them. It exists so one family line can be
// pulled out of a shared tree, printed, and shared on its own.
export type FilterMode =
  | "everyone"
  | "extended"
  | "strict-lineage"
  | "production"
  | "branch";

export interface PedigreeV3Layout {
  nodes: Map<string, { x: number; y: number; gen: number }>;
  edges: RoutedEdge[];
  bbox: { x: number; y: number; w: number; h: number };
  // Generation span of the laid-out set. gens are SIGNED (focal 0,
  // ancestors negative, descendants positive), so the number of
  // generations on screen is maxGen - minGen + 1 — NOT max+1. Computed
  // here once because every consumer that tried to derive it from
  // `nodes` seeded a max-reduce at 0 and silently discarded every
  // ancestor row (the "7 generations" bug).
  minGen: number;
  maxGen: number;
  genSpan: number;
  // Counts for sidebar UI; cheap to surface here.
  counts: { everyone: number; extended: number; strictLineage: number };
  lint: LintReport;
}

// Placement algorithm selection. "v4" = greedy rule-based rows (packs
// ancestor units flush, long buses when centering is infeasible);
// "v5" = PAV constraint solver (parents centered over children
// whenever geometrically feasible). Resolution order: explicit opt >
// NEXT_PUBLIC_PEDIGREE_PLACEMENT env > built-in default.
export type PlacementVersion = "v4" | "v5";

// Flipped to "v5" after the PAV-solver rollout (all fixtures verified
// against the frozen v4 golden snapshots); revert path: set this back
// to "v4", or NEXT_PUBLIC_PEDIGREE_PLACEMENT=v4, or ?placement=v4 on
// the debug page — placement-v4.ts stays in-tree for one burn-in
// release.
const DEFAULT_PLACEMENT: PlacementVersion = "v5";

export function resolvePlacement(
  explicit?: PlacementVersion
): PlacementVersion {
  if (explicit === "v4" || explicit === "v5") return explicit;
  const env =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_PEDIGREE_PLACEMENT
      : undefined;
  if (env === "v4" || env === "v5") return env;
  return DEFAULT_PLACEMENT;
}

export interface ComputeOpts {
  focusedId?: string | null;
  mode?: FilterMode;
  // Only used when mode === "production". Default 6/6, matching the
  // production tree's slider max.
  gensUp?: number;
  gensDown?: number;
  placement?: PlacementVersion;
  // Only meaningful when mode === "everyone". "off" restores the
  // pre-completeness-fix behaviour, where anyone the focal-anchored
  // classifier could not reach was silently absent from the layout.
  packing?: PackingMode;
}

export function computeRelatedSet(
  indexes: TreeIndexes,
  focusedId: string | null,
  mode: FilterMode,
  opts: { gensUp?: number; gensDown?: number } = {}
): Set<string> {
  if (mode === "everyone" || focusedId === null) {
    return new Set(indexes.personById.keys());
  }
  if (!indexes.personById.has(focusedId)) return new Set([focusedId]);
  if (mode === "strict-lineage") return strictLineage(indexes, focusedId);
  if (mode === "branch") {
    return branchFamily(indexes, focusedId, opts.gensDown ?? 6);
  }
  if (mode === "production") {
    return productionEquivalent(
      indexes,
      focusedId,
      opts.gensUp ?? 6,
      opts.gensDown ?? 6
    );
  }
  return extendedFamily(indexes, focusedId);
}

// "Production" filter — produces what the framework's output looks like
// (1p.png reference) but uncapped. Strict ahnentafel + immediate family,
// excluding cousins (descendants of ancestor-siblings) and grand-aunts/uncles
// (siblings of ancestors above focal's parent generation).
//
// Set:
//   1. Focal.
//   2. Focal's direct ancestors (transitive parents) up to gensUp.
//   3. Focal's direct descendants (transitive children) up to gensDown.
//   4. Focal's siblings (focal's parents' other children — ONE level).
//   5. Focal's spouse(s) + their direct ancestors up to gensUp.
//   6. Peripheral partners — for every person added above, their immediate
//      spouses (NO recursion). This is what brings in Tanja (Dirk's other
//      partner) and equivalents.
//
// Earlier "production" included cousins via BFS-from-ancestors-down to
// other children's children. The framework drops those silently in calcTree;
// V6 was producing a sprawled layout because it kept them. Matching the
// framework's de-facto effective output means dropping them in the filter.
function productionEquivalent(
  indexes: TreeIndexes,
  focusedId: string,
  gensUp: number,
  gensDown: number
): Set<string> {
  const allowed = new Set<string>([focusedId]);

  // 1+2. Focal's direct ancestors (transitive)
  const ancestorQueue: Array<[string, number]> = [[focusedId, 0]];
  while (ancestorQueue.length) {
    const [id, depth] = ancestorQueue.shift()!;
    if (depth >= gensUp) continue;
    for (const pid of indexes.parentsOf.get(id) ?? []) {
      if (allowed.has(pid) || !indexes.personById.has(pid)) continue;
      allowed.add(pid);
      ancestorQueue.push([pid, depth + 1]);
    }
  }

  // 3. Focal's direct descendants (transitive)
  const descQueue: Array<[string, number]> = [[focusedId, 0]];
  while (descQueue.length) {
    const [id, depth] = descQueue.shift()!;
    if (depth >= gensDown) continue;
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (allowed.has(cid) || !indexes.personById.has(cid)) continue;
      allowed.add(cid);
      descQueue.push([cid, depth + 1]);
    }
  }

  // 4. Focal's siblings (focal's parents' other children — one level only).
  // We deliberately do NOT walk other ancestors' children here — that path
  // produces aunts/uncles, which the framework drops.
  for (const pid of indexes.parentsOf.get(focusedId) ?? []) {
    for (const cid of indexes.childrenOf.get(pid) ?? []) {
      if (allowed.has(cid) || !indexes.personById.has(cid)) continue;
      allowed.add(cid);
    }
  }

  // 5. Focal's spouse(s) + their direct ancestors
  for (const sid of indexes.partnersOf.get(focusedId) ?? []) {
    if (allowed.has(sid) || !indexes.personById.has(sid)) continue;
    allowed.add(sid);
    const spouseQueue: Array<[string, number]> = [[sid, 0]];
    while (spouseQueue.length) {
      const [id, depth] = spouseQueue.shift()!;
      if (depth >= gensUp) continue;
      for (const pid of indexes.parentsOf.get(id) ?? []) {
        if (allowed.has(pid) || !indexes.personById.has(pid)) continue;
        allowed.add(pid);
        spouseQueue.push([pid, depth + 1]);
      }
    }
  }

  // 6. Peripheral partners (no recursion).
  const lineageSnapshot = Array.from(allowed);
  for (const id of lineageSnapshot) {
    if (id === focusedId) continue;
    for (const sid of indexes.partnersOf.get(id) ?? []) {
      if (allowed.has(sid) || !indexes.personById.has(sid)) continue;
      allowed.add(sid);
    }
  }

  return allowed;
}

// "Branch" filter — one family line, lifted out of a shared tree: the
// focal person, their partner(s), every descendant down to gensDown, and
// the people those descendants married. Nothing upward, nothing sideways.
//
// Set:
//   1. Blood — focal + transitive children, BFS bounded by gensDown.
//   2. One spouse hop over the BLOOD set only (no recursion).
//
// Restricting the hop to blood is what keeps the branch a branch. Hopping
// from the whole set instead (what productionEquivalent does, deliberately,
// to surface a parent's other partner) would walk out through a married-in
// spouse to their earlier marriage, and from there to a family that has no
// relation to this line at all.
//
// personById.has() guards everywhere, as in productionEquivalent: relations
// can dangle past a person the payload stripped, and a dangling id would
// otherwise re-enter the set as a card with nothing behind it.
function branchFamily(
  indexes: TreeIndexes,
  focusedId: string,
  gensDown: number
): Set<string> {
  const blood = new Set<string>([focusedId]);
  const queue: Array<[string, number]> = [[focusedId, 0]];
  while (queue.length) {
    const [id, depth] = queue.shift()!;
    if (depth >= gensDown) continue;
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (blood.has(cid) || !indexes.personById.has(cid)) continue;
      blood.add(cid);
      queue.push([cid, depth + 1]);
    }
  }

  const out = new Set(blood);
  for (const id of blood) {
    for (const sid of indexes.partnersOf.get(id) ?? []) {
      if (out.has(sid) || !indexes.personById.has(sid)) continue;
      out.add(sid);
    }
  }
  return out;
}

function strictLineage(indexes: TreeIndexes, focusedId: string): Set<string> {
  const out = new Set<string>([focusedId]);
  const upStack = [focusedId];
  while (upStack.length) {
    const id = upStack.pop()!;
    for (const pid of indexes.parentsOf.get(id) ?? []) {
      if (out.has(pid) || !indexes.personById.has(pid)) continue;
      out.add(pid);
      upStack.push(pid);
    }
  }
  const downStack = [focusedId];
  while (downStack.length) {
    const id = downStack.pop()!;
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (out.has(cid) || !indexes.personById.has(cid)) continue;
      out.add(cid);
      downStack.push(cid);
    }
  }
  return out;
}

function extendedFamily(indexes: TreeIndexes, focusedId: string): Set<string> {
  const blood = new Set<string>([focusedId]);
  const queue: string[] = [focusedId];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    for (const pid of indexes.parentsOf.get(id) ?? []) {
      if (blood.has(pid) || !indexes.personById.has(pid)) continue;
      blood.add(pid);
      queue.push(pid);
    }
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (blood.has(cid) || !indexes.personById.has(cid)) continue;
      blood.add(cid);
      queue.push(cid);
    }
  }
  const out = new Set(blood);
  for (const id of blood) {
    const partners = indexes.partnersOf.get(id);
    if (!partners) continue;
    const myKids = indexes.childrenOf.get(id) ?? [];
    if (myKids.length === 0) continue;
    for (const pid of partners) {
      if (out.has(pid) || !indexes.personById.has(pid)) continue;
      const theirKids = indexes.childrenOf.get(pid);
      if (!theirKids) continue;
      const theirKidSet = new Set(theirKids);
      for (const k of myKids) {
        if (theirKidSet.has(k) && blood.has(k)) {
          out.add(pid);
          break;
        }
      }
    }
  }
  return out;
}

const EMPTY: PedigreeV3Layout = {
  nodes: new Map(),
  edges: [],
  bbox: { x: 0, y: 0, w: 0, h: 0 },
  minGen: 0,
  maxGen: 0,
  genSpan: 0,
  counts: { everyone: 0, extended: 0, strictLineage: 0 },
  lint: {
    brokenEdges: [],
    overlappingCards: [],
    crossFamilyBusCollisions: [],
    totalEdges: 0,
    totalCards: 0,
  },
};

export function computePedigreeLayoutV3(
  indexes: TreeIndexes,
  opts: ComputeOpts = {}
): PedigreeV3Layout {
  const focusedId = opts.focusedId ?? null;
  const mode = opts.mode ?? "everyone";

  // V3's focal-anchored algorithm REQUIRES a focal person: it is what
  // anchors generations and lineage roles. For the unfocused case we
  // pick the first person in the tree as the anchor.
  //
  // The anchor bounds what the CLASSIFIER can reach, not what the layout
  // contains. In "everyone" mode the leftover-component pass below picks
  // up every person the focal-anchored walk could not reach — separate
  // branches, in-law families, spouse-of-spouse chains — and lays each
  // out with the same pipeline, anchored on its own local focal. (This
  // comment used to argue that 13k people across unconnected components
  // "isn't really a tree visualization"; that was a rationalisation of a
  // bug. The filter's own description promises those branches.)
  let actualFocal = focusedId;
  if (actualFocal === null) {
    const first = indexes.personById.keys().next().value;
    if (!first) return EMPTY;
    actualFocal = first;
  }
  if (!indexes.personById.has(actualFocal)) return EMPTY;

  const allowed = computeRelatedSet(indexes, focusedId, mode, {
    gensUp: opts.gensUp,
    gensDown: opts.gensDown,
  });
  if (!allowed.has(actualFocal)) allowed.add(actualFocal);

  const gen = assignGenerations(indexes, allowed, actualFocal);
  const { roles } = classifyLineage(indexes, actualFocal, allowed);

  // Placement. V4 — greedy Reingold-Tilford rows; V5 — PAV constraint
  // solver (see placement-v5.ts). Same signature, same downstream
  // contract: Map of slot-left-edge positions on the SLOT grid.
  const placement = resolvePlacement(opts.placement);
  const positions =
    placement === "v5"
      ? placeV5(indexes, allowed, gen, roles, actualFocal)
      : placeV4(indexes, allowed, gen, roles, actualFocal);

  // "Everyone" completeness. Both placers only place people the
  // focal-anchored classifier gave a role to; in every other mode that
  // IS the requested set, but "everyone" means everyone. Pack whatever
  // is left into blocks to the right of the main layout — see
  // component-packing.ts. Strict no-op when nothing is left over, which
  // is what keeps the golden snapshots frozen.
  let packedCount = 0;
  if (mode === "everyone" && resolvePacking(opts.packing) === "on") {
    packedCount = placeLeftoverComponents(
      indexes,
      allowed,
      gen,
      positions,
      placement
    ).placedCount;
  }

  // Belt-and-suspenders collision pass (V4 should produce no
  // overlaps but defend against edge cases on real data).
  const coupledPairs = new Set<string>();
  for (const [a, partners] of indexes.partnersOf) {
    for (const b of partners) {
      if (!positions.has(a) || !positions.has(b)) continue;
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      coupledPairs.add(k);
    }
  }
  resolveCollisions(positions, coupledPairs);

  // The span guard is only armed when packing actually moved someone.
  // With no packed blocks there are no cross-canvas couples to defuse,
  // and passing a finite threshold would be a behaviour change on every
  // existing layout (and every golden snapshot).
  const edges = routeEdges(
    indexes,
    positions,
    packedCount > 0 ? { maxCoupleSpanX: FAR_COUPLE_SPAN_X } : {}
  );

  // Build node map with x, y, gen. Compute raw bbox.
  const nodes = new Map<string, { x: number; y: number; gen: number }>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minGen = Infinity;
  let maxGen = -Infinity;
  for (const [id, p] of positions) {
    const g = gen.get(id) ?? 0;
    nodes.set(id, { x: p.x, y: p.y, gen: g });
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (g < minGen) minGen = g;
    if (g > maxGen) maxGen = g;
  }

  // Lint runs against the unshifted positions/edges — pure geometric
  // checks (do edge endpoints match card boundaries, do cards overlap)
  // that don't care about absolute coordinates. Capture before we
  // normalize below or the position/edge offsets stop matching.
  const lint = lintLayout(positions, edges);

  // Normalize coordinates so the layout starts at (0,0). V3's
  // focal-anchored placement puts focal at x=0, which means ancestor
  // generations land at NEGATIVE x and y (focal at bottom of its
  // ancestor cone, ancestors above). Without normalization, ~half the
  // edges sit outside the SVG viewport (0..canvasW, 0..canvasH) and
  // get clipped by the SVG default overflow:hidden — that's the
  // "ancestor connectors invisible while cards render" bug
  // (1.15.png / 1.16.png; diag confirmed bbox.x=-1300, bbox.y=-1200,
  // oob=61). Shifting every node and every edge.point by (-minX, -minY)
  // makes the entire layout positive-coordinate, so the SVG viewport
  // contains everything regardless of CSS or browser quirks.
  const dx = minX === Infinity ? 0 : -minX;
  const dy = minY === Infinity ? 0 : -minY;
  if (dx !== 0 || dy !== 0) {
    for (const [id, n] of nodes) {
      nodes.set(id, { x: n.x + dx, y: n.y + dy, gen: n.gen });
    }
    for (const e of edges) {
      for (let i = 0; i < e.points.length; i++) {
        e.points[i] += i % 2 === 0 ? dx : dy;
      }
    }
  }

  // Counts for the dropdown UI.
  const counts = {
    everyone: indexes.personById.size,
    extended:
      focusedId !== null
        ? computeRelatedSet(indexes, focusedId, "extended").size
        : indexes.personById.size,
    strictLineage:
      focusedId !== null
        ? computeRelatedSet(indexes, focusedId, "strict-lineage").size
        : indexes.personById.size,
  };

  const empty = nodes.size === 0;
  return {
    nodes,
    edges,
    bbox: {
      x: 0,
      y: 0,
      w: maxX === -Infinity ? 0 : maxX - minX,
      h: maxY === -Infinity ? 0 : maxY - minY,
    },
    minGen: empty ? 0 : minGen,
    maxGen: empty ? 0 : maxGen,
    genSpan: empty ? 0 : maxGen - minGen + 1,
    counts,
    lint,
  };
}
