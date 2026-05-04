import type { TreeIndexes } from "../indexes";

// Phase 2 — Generation assignment via Kahn's longest-path layering.
//
// gen[v] = max(gen of any present-and-allowed parent) + 1, with roots
// (no parents in set) at gen 0. Cycles are salvaged: any v unvisited
// by Kahn's is forced to gen 0. Real data shouldn't have cycles, so
// this is purely defensive.

export function assignGenerations(
  indexes: TreeIndexes,
  allowed?: Set<string>
): Map<string, number> {
  const isAllowed = (id: string) =>
    allowed ? allowed.has(id) : indexes.personById.has(id);

  const gen = new Map<string, number>();
  const indeg = new Map<string, number>();

  for (const [id] of indexes.personById) {
    if (!isAllowed(id)) continue;
    const parents = (indexes.parentsOf.get(id) ?? []).filter(isAllowed);
    indeg.set(id, parents.length);
  }

  const queue: string[] = [];
  for (const [id, deg] of indeg) {
    if (deg === 0) {
      gen.set(id, 0);
      queue.push(id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const g = gen.get(id)!;
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (!isAllowed(cid)) continue;
      const newG = Math.max(gen.get(cid) ?? -Infinity, g + 1);
      gen.set(cid, newG);
      const newDeg = (indeg.get(cid) ?? 0) - 1;
      indeg.set(cid, newDeg);
      if (newDeg === 0) queue.push(cid);
    }
  }

  for (const [id] of indexes.personById) {
    if (!isAllowed(id)) continue;
    if (!gen.has(id)) gen.set(id, 0);
  }

  return gen;
}
