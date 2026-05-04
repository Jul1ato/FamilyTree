import type { TreeIndexes } from "../indexes";
import type { FocalGraph, LineageRole, Side } from "./types";

// Phase 1 — Lineage role classifier.
//
// Classifies every person in `allowed` by their relationship to the
// focal person. Output drives every subsequent phase: ancestors are
// placed via ahnentafel, descendants via top-down tree, ancestor-
// siblings (uncles/aunts) and cousins via sibling expansion at each
// ancestor level, spouses adjacent to whoever they're married to.
//
// Algorithm:
//   1. Mark focal.
//   2. BFS up via parents → ancestor(depth, side). Side comes from
//      which of focal's two parents the chain started from.
//   3. BFS down from focal via children → descendant(depth).
//   4. For each ancestor, BFS down via children EXCLUDING the child
//      that led back to focal:
//        - Direct other children of an ancestor = ancestor-sibling
//        - Their descendants = cousin
//      Each tagged with `via` = the ancestor we branched off from
//      and `side` inherited from that ancestor.
//   5. Partners of anyone classified above (and present in allowed)
//      are tagged spouse(of=<the classified id>).
//
// Notes:
//   - A person may be reachable via multiple paths (e.g. a cousin
//     could also be an in-law). The first classification wins; we
//     never reclassify. Order is: focal → ancestor → descendant →
//     ancestor-sibling/cousin → spouse. This matches what a viewer
//     intuits ("she's my aunt, not my wife's cousin").
//   - The parent-child graph may have cycles in adversarial data;
//     the BFS is `visited`-guarded.

export function classifyLineage(
  indexes: TreeIndexes,
  focalId: string,
  allowed: Set<string>
): FocalGraph {
  const roles = new Map<string, LineageRole>();
  if (!allowed.has(focalId)) {
    return { focalId, roles };
  }
  roles.set(focalId, { kind: "focal" });

  // ── Step 1: ancestors ──────────────────────────────────────────
  // BFS up from focal, tagging each parent with depth and side.
  // Side is determined by which of focal's parents we started from.
  const focalParents = (indexes.parentsOf.get(focalId) ?? []).filter((p) =>
    allowed.has(p)
  );

  const ancestorViaSide = new Map<string, Side>(); // ancestor id → side
  for (let i = 0; i < focalParents.length && i < 2; i++) {
    const side: Side = i === 0 ? "left" : "right";
    walkAncestors(indexes, allowed, roles, ancestorViaSide, focalParents[i], 1, side);
  }

  // ── Step 2: descendants ────────────────────────────────────────
  walkDescendants(indexes, allowed, roles, focalId);

  // ── Step 3: ancestor-siblings (uncles/aunts) and cousins ───────
  // For each ancestor, look at their children. Skip the one that's on
  // the main line back to focal. Mark the rest as ancestor-sibling +
  // cousin descendants.
  for (const [aid, role] of Array.from(roles.entries())) {
    if (role.kind !== "ancestor") continue;
    const ancestorDepth = role.depth;
    const side = role.side;
    const childrenOfAncestor = (indexes.childrenOf.get(aid) ?? []).filter((c) =>
      allowed.has(c)
    );
    for (const cid of childrenOfAncestor) {
      const cRole = roles.get(cid);
      // Skip if this child is on the main spine back to focal —
      // they're already an ancestor or the focal.
      if (cRole && (cRole.kind === "focal" || cRole.kind === "ancestor")) {
        continue;
      }
      // Already tagged in another role? Don't override.
      if (cRole) continue;
      // ancestor-sibling lives at the SAME generation as the ancestor's
      // child generation (one below the ancestor).
      const siblingDepth = ancestorDepth - 1;
      roles.set(cid, {
        kind: "ancestor-sibling",
        depth: siblingDepth,
        side,
        via: aid,
      });
      // Recurse down — their descendants become cousins.
      walkCousins(indexes, allowed, roles, cid, siblingDepth, side, aid);
    }
  }

  // ── Step 4: spouses ────────────────────────────────────────────
  for (const [pid, role] of Array.from(roles.entries())) {
    if (role.kind === "spouse") continue;
    const partners = (indexes.partnersOf.get(pid) ?? []).filter((p) =>
      allowed.has(p)
    );
    for (const partnerId of partners) {
      if (roles.has(partnerId)) continue;
      roles.set(partnerId, { kind: "spouse", of: pid });
    }
  }

  return { focalId, roles };
}

function walkAncestors(
  indexes: TreeIndexes,
  allowed: Set<string>,
  roles: Map<string, LineageRole>,
  sideMap: Map<string, Side>,
  startId: string,
  startDepth: number,
  side: Side
): void {
  const queue: Array<[string, number]> = [[startId, startDepth]];
  while (queue.length) {
    const [id, depth] = queue.shift()!;
    if (roles.has(id)) continue;
    roles.set(id, { kind: "ancestor", depth, side });
    sideMap.set(id, side);
    for (const pid of indexes.parentsOf.get(id) ?? []) {
      if (!allowed.has(pid)) continue;
      if (roles.has(pid)) continue;
      queue.push([pid, depth + 1]);
    }
  }
}

function walkDescendants(
  indexes: TreeIndexes,
  allowed: Set<string>,
  roles: Map<string, LineageRole>,
  focalId: string
): void {
  const queue: Array<[string, number]> = [];
  for (const cid of indexes.childrenOf.get(focalId) ?? []) {
    if (allowed.has(cid) && !roles.has(cid)) queue.push([cid, 1]);
  }
  while (queue.length) {
    const [id, depth] = queue.shift()!;
    if (roles.has(id)) continue;
    roles.set(id, { kind: "descendant", depth });
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (!allowed.has(cid) || roles.has(cid)) continue;
      queue.push([cid, depth + 1]);
    }
  }
}

function walkCousins(
  indexes: TreeIndexes,
  allowed: Set<string>,
  roles: Map<string, LineageRole>,
  startId: string,
  startDepth: number,
  side: Side,
  via: string
): void {
  // Going DOWN via children means each step is one gen BELOW the
  // previous (depth decreases by 1). PUncle at depth 1 → PCousin at
  // depth 0 (same gen as focal) → PCousin's kid at depth -1.
  const queue: Array<[string, number]> = [];
  for (const cid of indexes.childrenOf.get(startId) ?? []) {
    if (allowed.has(cid) && !roles.has(cid)) queue.push([cid, startDepth - 1]);
  }
  while (queue.length) {
    const [id, depth] = queue.shift()!;
    if (roles.has(id)) continue;
    roles.set(id, { kind: "cousin", depth, side, via });
    for (const cid of indexes.childrenOf.get(id) ?? []) {
      if (!allowed.has(cid) || roles.has(cid)) continue;
      queue.push([cid, depth - 1]);
    }
  }
}
