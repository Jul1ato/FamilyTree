import type { TreeIndexes } from "../indexes";
import { assignGenerations } from "./layering";
import { computeWidths } from "./widths";
import { classifyLineage } from "./lineage-roles";
import { placeV4 } from "./placement-v4";
import { routeEdges, type RoutedEdge } from "./edge-routing";
import { resolveCollisions } from "./collision-resolution";
import { lintLayout, type LintReport } from "./layout-lint";

export { lintLayout, type LintReport };

export { SLOT } from "./types";
export type { LineageRole, Side } from "./types";
export type { RoutedEdge, EdgeKind } from "./edge-routing";

// Filter modes — same shape as V2 had. Reused.
export type FilterMode = "everyone" | "extended" | "strict-lineage";

export interface PedigreeV3Layout {
  nodes: Map<string, { x: number; y: number; gen: number }>;
  edges: RoutedEdge[];
  bbox: { x: number; y: number; w: number; h: number };
  // Counts for sidebar UI; cheap to surface here.
  counts: { everyone: number; extended: number; strictLineage: number };
  lint: LintReport;
}

export interface ComputeOpts {
  focusedId?: string | null;
  mode?: FilterMode;
}

export function computeRelatedSet(
  indexes: TreeIndexes,
  focusedId: string | null,
  mode: FilterMode
): Set<string> {
  if (mode === "everyone" || focusedId === null) {
    return new Set(indexes.personById.keys());
  }
  if (!indexes.personById.has(focusedId)) return new Set([focusedId]);
  if (mode === "strict-lineage") return strictLineage(indexes, focusedId);
  return extendedFamily(indexes, focusedId);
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

  // V3's focal-anchored algorithm REQUIRES a focal person. For the
  // unfocused/everyone case without a focal, we fall back to picking
  // the first person in the tree and laying out their extended
  // family. This is a reasonable behavior since rendering 13k people
  // across multiple unconnected components in one canvas isn't really
  // a "tree visualization" anyway.
  let actualFocal = focusedId;
  if (actualFocal === null) {
    const first = indexes.personById.keys().next().value;
    if (!first) return EMPTY;
    actualFocal = first;
  }
  if (!indexes.personById.has(actualFocal)) return EMPTY;

  const allowed = computeRelatedSet(indexes, focusedId, mode);
  if (!allowed.has(actualFocal)) allowed.add(actualFocal);

  const gen = assignGenerations(indexes, allowed);
  const { roles } = classifyLineage(indexes, actualFocal, allowed);

  // V4 — Reingold-Tilford bottom-up placement. Children placed first
  // at natural width; parents centered over their actual placed kids.
  // No subtree-width pre-allocation, so siblings are tight.
  const positions = placeV4(indexes, allowed, gen, roles, actualFocal);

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

  const edges = routeEdges(indexes, positions);

  // Build node map with x, y, gen. Compute bbox.
  const nodes = new Map<string, { x: number; y: number; gen: number }>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [id, p] of positions) {
    const g = gen.get(id) ?? 0;
    nodes.set(id, { x: p.x, y: p.y, gen: g });
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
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

  return {
    nodes,
    edges,
    bbox: {
      x: minX === Infinity ? 0 : minX,
      y: minY === Infinity ? 0 : minY,
      w: maxX === -Infinity ? 0 : maxX - minX,
      h: maxY === -Infinity ? 0 : maxY - minY,
    },
    counts,
    lint: lintLayout(positions, edges),
  };
}
