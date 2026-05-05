import type { TreeIndexes } from "../indexes";

// Phase 2 — Generation assignment.
//
// `assignGenerations` (the production / focal-aware variant) uses BFS
// from the focal with SIGNED gens: focal=0, ancestors negative, descendants
// positive. This guarantees that partners with at least one shared child
// in the allowed set land at the same gen, because both partners are
// reached via the same step (child → its parents). Without this guarantee,
// V6's earlier Kahn's-longest-path layering put partners at different
// gens whenever their ancestor chains had different recorded depths
// (the "Aneta and Dirk on different rows" bug).
//
// `assignGenerationsKahn` (legacy) is the previous Kahn's-based layering;
// retained only because the existing fixture tests expect non-negative
// gens. Real-data layouts go through `assignGenerations` via
// computePedigreeLayoutV3.

export function assignGenerations(
  indexes: TreeIndexes,
  allowed: Set<string>,
  focusedId?: string | null
): Map<string, number> {
  // Without a focal, fall back to legacy Kahn's-longest-path. Tests use
  // this path. (computePedigreeLayoutV3 always passes a focal.)
  if (!focusedId || !allowed.has(focusedId)) {
    return assignGenerationsKahn(indexes, allowed);
  }

  const gen = new Map<string, number>();
  gen.set(focusedId, 0);

  // BFS UP via parents: each parent is one gen above its child.
  const upQueue: Array<[id: string, g: number]> = [[focusedId, 0]];
  while (upQueue.length) {
    const [id, g] = upQueue.shift()!;
    for (const pid of indexes.parentsOf.get(id) ?? []) {
      if (!allowed.has(pid)) continue;
      const existing = gen.get(pid);
      if (existing !== undefined) continue;
      gen.set(pid, g - 1);
      upQueue.push([pid, g - 1]);
    }
  }

  // BFS DOWN via children from anyone already gen-assigned. Couples-with-
  // shared-kids share the same gen because both partners reach a given
  // child via the same gen-1 step.
  // Iterating until fixed point handles peripheral spouses being added
  // later (their gen is inherited from their partner).
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, g] of Array.from(gen.entries())) {
      for (const cid of indexes.childrenOf.get(id) ?? []) {
        if (!allowed.has(cid)) continue;
        const existing = gen.get(cid);
        if (existing === undefined) {
          gen.set(cid, g + 1);
          changed = true;
        }
      }
    }
  }

  // Peripheral spouses of anyone in the gen map: inherit partner's gen.
  // This catches partners-with-no-shared-kids (e.g., Tanja, Dirk's other
  // partner) so they land on the same row as their lineage partner.
  for (const id of allowed) {
    if (gen.has(id)) continue;
    const partners = (indexes.partnersOf.get(id) ?? []).filter((p) => gen.has(p));
    if (partners.length > 0) {
      // If multiple partners are placed, take the most-common gen.
      const partnerGens = partners.map((p) => gen.get(p)!);
      gen.set(id, partnerGens[0]); // first one wins; deterministic
    }
  }

  // Defensive: anyone still unset gets gen 0 (cycles, isolated nodes).
  for (const id of allowed) {
    if (!gen.has(id)) gen.set(id, 0);
  }

  return gen;
}

// Legacy Kahn's-longest-path layering. Used only when assignGenerations
// is called without a focal (test fixtures + visual-zoom tests).
function assignGenerationsKahn(
  indexes: TreeIndexes,
  allowed: Set<string>
): Map<string, number> {
  const isAllowed = (id: string) => allowed.has(id);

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
