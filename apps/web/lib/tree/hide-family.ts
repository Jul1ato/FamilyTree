import type { TreeIndexes } from "./indexes";

// Given a starting person, compute the set of persons that make up
// "their family" for the hide-whole-family action in the person drawer.
//
// The intent: an admin clicks this on an in-law (someone married into
// the tree from outside) and wants to hide their ENTIRE side of the
// family — parents, siblings, grandparents, cousins, and all those
// people's partners/descendants — without touching the admin's own
// bloodline.
//
// The rule: start at P and walk OUT through P's parents only. From
// there, BFS freely through every parent/partner/child edge. We never
// cross back through P, so P's own partners and P's own descendants
// stay untouched (they might be our bloodline).
//
// Edge cases:
//   * P has no parents in the tree → only P gets hidden.
//   * P's ancestors also sit on our bloodline (pedigree collapse /
//     cousin marriage) → we'd include our own relatives. The caller
//     is expected to preview the list before committing.
//   * Relations marked "lives_with" are treated the same as partner
//     because buildIndexes collapses both into partnersOf.
export function computeFamilyToHide(
  indexes: TreeIndexes,
  personId: string
): string[] {
  const toHide = new Set<string>([personId]);

  // Seed with P's parents only — we deliberately skip P's partners
  // and P's children at this first step so we don't cross over into
  // the other side of the tree.
  const queue: string[] = [...(indexes.parentsOf.get(personId) ?? [])];

  while (queue.length > 0) {
    const x = queue.shift()!;
    if (toHide.has(x)) continue;
    toHide.add(x);

    // From an already-included family member we walk through ALL
    // their relations. The one exception is stepping back into P
    // itself, which would re-open the path to the bloodline.
    const neighbors = [
      ...(indexes.parentsOf.get(x) ?? []),
      ...(indexes.partnersOf.get(x) ?? []),
      ...(indexes.childrenOf.get(x) ?? []),
    ];
    for (const y of neighbors) {
      if (y === personId) continue;
      if (toHide.has(y)) continue;
      queue.push(y);
    }
  }

  return Array.from(toHide);
}
