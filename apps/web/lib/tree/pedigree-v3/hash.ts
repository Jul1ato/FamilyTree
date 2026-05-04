// V6 — deterministic hash + canonicalization helpers.
//
// `parentsKeyOf` MUST be canonical (sort then join). Without this,
// the same family lands on a different lane every reload (different
// parent ordering across the data pipeline → different hash → different
// lane), which would re-introduce the bus-stripe bug under another guise.
//
// `fnv1aHash` is the standard 32-bit FNV-1a hash. Pure, deterministic,
// no allocations. Distribution across 32 lanes is statistically uniform
// for our key shape (id1|id2 strings of human-readable IDs).

export function parentsKeyOf(parentIds: readonly string[]): string {
  return parentIds.slice().sort().join("|");
}

export function fnv1aHash(s: string): number {
  let h = 2166136261; // FNV-1a 32-bit offset basis
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619); // FNV-1a 32-bit prime
  }
  return h >>> 0; // unsigned 32-bit
}
