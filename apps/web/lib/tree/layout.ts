// Vendored relatives-tree fork (./calcTree-vendored/) — same algorithm
// as the upstream npm package, but with `inChildDirection` modified to
// seed walks from ALL families (not just FamilyType.root). This unblocks
// ancestor-siblings / cousins / aunts-uncles which the upstream silently
// drops. See calcTree-vendored/README.md for rationale.
import calcTree from "./calcTree-vendored";
import type { Node as RTNode, Connector } from "./calcTree-vendored/types";
import type { TreeIndexes } from "./indexes";
import type { TreePerson } from "./types";

// Layout math. Ports the approach from crmn111/FamilyTreePOC with every
// known `relatives-tree` workaround baked in:
//
//  1. Exclude N.N. placeholders from the allowed set.
//  2. Dedupe relations.
//  3. Cap parents at 2 per person, BFS-nearest wins.
//  4. Rebuild children as the reverse of the capped parents map.
//  5. Layout-root at a child of the focused person (so spouse's
//     ancestors get traced upward by calcTree).
//  6. calcTree throws on certain inputs; wrap in try/catch.
//
// Slot and card dimensions are tuned for ~200px cards with breathing
// room between generations.

const CARD_W = 210;
const CARD_H = 70;
const SLOT_W = 260;
const SLOT_H = 120;
const HALF_W = SLOT_W / 2;
const HALF_H = SLOT_H / 2;
const CARD_OFFSET_X = (SLOT_W - CARD_W) / 2;
const CARD_OFFSET_Y = (SLOT_H - CARD_H) / 2;

export const CARD_DIMENSIONS = { CARD_W, CARD_H };

export interface TreeLayout {
  nodes: Array<{ id: string; x: number; y: number }>;
  connectors: readonly Connector[];
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
}

type Gender = "male" | "female";
type RelType = "blood" | "married" | "divorced" | "adopted" | "half";

// Empirically-determined caps for the graceful-retry ladder. The first
// value is the optimistic cap — relatives-tree usually handles ~1500
// nodes on Julian-shape graphs even though the conservative literature
// says "a few hundred". When calcTree throws, we step down through the
// ladder rather than returning a blank layout.
const CAP_LADDER = [1500, 800, 400, 200] as const;

export function computeLayout(
  indexes: TreeIndexes,
  focusedId: string,
  gensUp: number,
  gensDown: number
): TreeLayout {
  for (const cap of CAP_LADDER) {
    const result = computeLayoutWithCap(indexes, focusedId, gensUp, gensDown, cap);
    if (result) return result;
  }
  return EMPTY_LAYOUT;
}

const EMPTY_LAYOUT: TreeLayout = {
  nodes: [],
  connectors: [],
  width: 0,
  height: 0,
  canvasWidth: 0,
  canvasHeight: 0,
};

// Exported for the framework-uncap spike (apps/web/lib/tree/scripts/framework-spike.ts).
// Production callers should keep using `computeLayout` (with cap-ladder).
// Pass WINDOW_CAP = Number.MAX_SAFE_INTEGER to disable the cap.
export function computeLayoutWithCap(
  indexes: TreeIndexes,
  focusedId: string,
  gensUp: number,
  gensDown: number,
  WINDOW_CAP: number
): TreeLayout | null {
  if (!indexes.personById.has(focusedId)) return EMPTY_LAYOUT;

  // ── Phase 1: BFS window — three passes, lineage-first ────────────
  //
  // The earlier single-pass BFS treated partners, children, and parents
  // as equally-prioritized neighbors. That order is wrong: by the time
  // we'd processed every partner-of-ancestor's spouse and traced their
  // ancestors, the window held thousands of persons and the focused
  // person's own grandparents hadn't even been reached. relatives-tree's
  // calcTree chokes on layouts that big and the canvas went blank.
  //
  // Three passes instead, sharing a single allowed/bfsOrder pair so the
  // downstream phases see the same shape they always have:
  //   1. Lineage spine — focused person's parents (up to gensUp) and
  //      children (down to gensDown). No partners. This is the tree
  //      we actually want to render.
  //   2. Direct-spouse lineage — focused person's partner(s) and their
  //      ancestors/descendants under the same gen bounds. Preserves
  //      today's "spouse's family-of-origin is visible" intent.
  //   3. Peripheral partners — every other person collected so far gets
  //      their immediate spouses pulled in. NO recursion: a grandfather's
  //      wife appears as a node, but her parents do not. This is the
  //      step that used to snowball into multi-thousand-person windows.
  //
  // WINDOW_CAP stays as a last-resort backstop (cycles, mega-families).
  // Caller passes it via the CAP_LADDER retry — first try is 1500, and
  // we step down on calcTree failure.
  const allowed = new Set<string>();
  const bfsOrder = new Map<string, number>();
  let order = 0;
  allowed.add(focusedId);
  bfsOrder.set(focusedId, order++);

  // BFS walks both directions from any reached node, bounded only by
  // col ∈ [-gensUp, +gensDown]. This intentionally captures siblings
  // and cousins (sideways via parent → other-children) — the breadth
  // that makes a focused-tree feel like a family rather than a thin
  // vertical line. Partner-chain explosion (which the old `dir`-
  // tracked walker existed to prevent) is still impossible here:
  // pass 1's BFS doesn't traverse partner edges. Partners are added
  // exclusively in passes 2 and 3 with their own bounds.
  type Step = [id: string, col: number];

  function tryAdd(id: string, col: number, queue: Step[]): boolean {
    if (allowed.size >= WINDOW_CAP) return false;
    allowed.add(id);
    bfsOrder.set(id, order++);
    queue.push([id, col]);
    return true;
  }

  function walkLineage(queue: Step[]): void {
    bfs: while (queue.length > 0) {
      const [id, col] = queue.shift()!;
      if (col + 1 <= gensDown) {
        for (const cid of indexes.childrenOf.get(id) ?? []) {
          if (allowed.has(cid)) continue;
          if (!tryAdd(cid, col + 1, queue)) break bfs;
        }
      }
      if (col - 1 >= -gensUp) {
        for (const pid of indexes.parentsOf.get(id) ?? []) {
          if (allowed.has(pid)) continue;
          if (!tryAdd(pid, col - 1, queue)) break bfs;
        }
      }
    }
  }

  // Pass 1 — focused person's lineage. BFS spreads both up and down
  // from any reached node; siblings (via parent → other-children) and
  // cousins (via grandparent → uncle → cousin) get visited too.
  walkLineage([[focusedId, 0]]);

  // Pass 2 — direct partners + their own lineage. Each partner enters
  // with dir=any so their ancestors and descendants are both reachable
  // (in practice their descendants are likely already in `allowed`
  // from pass 1, since the focused person's children are also the
  // partner's children — that's fine, allowed.has() guards against
  // re-adding).
  for (const sid of indexes.partnersOf.get(focusedId) ?? []) {
    if (allowed.has(sid)) continue;
    const queue2: Step[] = [];
    if (!tryAdd(sid, 0, queue2)) break;
    walkLineage(queue2);
  }

  // Pass 3 — peripheral partners only (no recursion). Snapshot the
  // lineage so we don't iterate over partners we add in this same
  // pass. Each non-focused-person in the lineage gets their immediate
  // spouses pulled in WITHOUT a walkLineage call — that's the
  // sideways travel that was producing the 4k-person explosion.
  const lineageSnapshot = Array.from(allowed);
  peripheral: for (const id of lineageSnapshot) {
    if (id === focusedId) continue; // already covered by pass 2
    for (const sid of indexes.partnersOf.get(id) ?? []) {
      if (allowed.has(sid)) continue;
      if (allowed.size >= WINDOW_CAP) break peripheral;
      allowed.add(sid);
      bfsOrder.set(sid, order++);
    }
  }

  // ── Phase 2: approved parents (capped 2, BFS-nearest wins) ────────
  const byBfsOrder = (a: string, b: string) =>
    (bfsOrder.get(a) ?? Infinity) - (bfsOrder.get(b) ?? Infinity);

  const uniqInAllowed = (ids: string[] | undefined): string[] => {
    if (!ids) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const x of ids) {
      if (!allowed.has(x) || seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    }
    return out;
  };

  const approvedParents = new Map<string, string[]>();
  for (const id of allowed) {
    const uniq = uniqInAllowed(indexes.parentsOf.get(id));
    if (uniq.length > 2) uniq.sort(byBfsOrder);
    approvedParents.set(id, uniq.slice(0, 2));
  }
  const approvedChildren = new Map<string, string[]>();
  for (const [child, ps] of approvedParents) {
    for (const parent of ps) {
      const arr = approvedChildren.get(parent);
      if (arr) arr.push(child);
      else approvedChildren.set(parent, [child]);
    }
  }

  // ── Phase 3: build relatives-tree node list ──────────────────────
  // We use local string-literal aliases for Gender/RelType (see top of
  // file). At runtime the string values are identical to the library's
  // `const enum` members, but `isolatedModules: true` forbids importing
  // a `const enum` across packages. We cast the built list at the
  // calcTree call below. Same sidestep as crmn111/FamilyTreePOC.
  interface RtBuildNode {
    id: string;
    gender: Gender;
    parents: Array<{ id: string; type: RelType }>;
    children: Array<{ id: string; type: RelType }>;
    spouses: Array<{ id: string; type: RelType }>;
    siblings: Array<{ id: string; type: RelType }>;
  }
  const rtNodes: RtBuildNode[] = [];
  for (const id of allowed) {
    const person = indexes.personById.get(id);
    if (!person) continue;
    const parents = (approvedParents.get(id) ?? []).map((pid) => ({
      id: pid,
      type: "blood" as RelType,
    }));
    const children = (approvedChildren.get(id) ?? []).map((cid) => ({
      id: cid,
      type: "blood" as RelType,
    }));
    const spouses = uniqInAllowed(indexes.partnersOf.get(id)).map((sid) => ({
      id: sid,
      type: "married" as RelType,
    }));

    const siblingSet = new Set<string>();
    for (const pid of approvedParents.get(id) ?? []) {
      for (const cid of approvedChildren.get(pid) ?? []) {
        if (cid !== id) siblingSet.add(cid);
      }
    }
    const siblings = Array.from(siblingSet).map((sid) => ({
      id: sid,
      type: "blood" as RelType,
    }));

    rtNodes.push({
      id,
      gender: genderFor(person),
      parents,
      children,
      spouses,
      siblings,
    });
  }

  if (rtNodes.length === 0) return EMPTY_LAYOUT;

  // ── Phase 4: pick layout root ────────────────────────────────────
  // relatives-tree traces ancestors only upward from the layout root.
  // If we root at the focused person, their spouse's ancestors are
  // invisible. Rooting at a CHILD of the focused person fixes this —
  // the child has both "main-line + spouse-line" as parents, so both
  // ancestor chains get traced.
  const focusChildren = (approvedChildren.get(focusedId) ?? []).filter((id) =>
    allowed.has(id)
  );
  const layoutRootId = focusChildren[0] ?? focusedId;

  // Pre-flight: relatives-tree's calcTree throws opaque errors like
  // "Cannot set properties of undefined (setting 'pos')" when the graph
  // isn't internally consistent. We scrub every class of inconsistency
  // it cares about, then try/catch as a final safety net.
  const idsInList = new Set(rtNodes.map((n) => n.id));
  if (!idsInList.has(layoutRootId)) return EMPTY_LAYOUT;

  // 1) Drop references to ids that aren't in the node list and drop
  //    self-loops (A lists itself as parent/child/spouse/sibling).
  for (const n of rtNodes) {
    n.parents = n.parents.filter((p) => p.id !== n.id && idsInList.has(p.id));
    n.children = n.children.filter((c) => c.id !== n.id && idsInList.has(c.id));
    n.spouses = n.spouses.filter((s) => s.id !== n.id && idsInList.has(s.id));
    n.siblings = n.siblings.filter((s) => s.id !== n.id && idsInList.has(s.id));
  }

  const byId = new Map(rtNodes.map((n) => [n.id, n]));

  // 2) Break parent↔child cycles. If A is a parent of B AND a descendant
  //    of B, keep only the "upward" direction from B (i.e. drop A's
  //    parent-of-B edge). Walk descendants once per node; bad data with
  //    cycles is rare so this is cheap.
  for (const n of rtNodes) {
    const descendants = new Set<string>();
    const stack = [n.id];
    while (stack.length) {
      const cur = stack.pop()!;
      const cn = byId.get(cur);
      if (!cn) continue;
      for (const c of cn.children) {
        if (descendants.has(c.id) || c.id === n.id) continue;
        descendants.add(c.id);
        stack.push(c.id);
      }
    }
    n.parents = n.parents.filter((p) => !descendants.has(p.id));
  }

  // 3) Symmetrize parent↔child. If A lists B as parent, ensure B lists
  //    A as child — otherwise calcTree leaves dangling Units.
  for (const n of rtNodes) {
    for (const p of n.parents) {
      const parent = byId.get(p.id);
      if (!parent) continue;
      if (!parent.children.some((c) => c.id === n.id)) {
        parent.children.push({ id: n.id, type: p.type });
      }
    }
  }
  // And the reverse: if a child lists A as parent of, A should list that
  // child. Also catch the case where a child lists a parent that doesn't
  // yet list them.
  for (const n of rtNodes) {
    for (const c of n.children) {
      const child = byId.get(c.id);
      if (!child) continue;
      if (!child.parents.some((p) => p.id === n.id)) {
        child.parents.push({ id: n.id, type: c.type });
      }
    }
  }

  // 4) Spouse symmetry.
  for (const n of rtNodes) {
    for (const s of n.spouses) {
      const spouse = byId.get(s.id);
      if (!spouse) continue;
      if (!spouse.spouses.some((x) => x.id === n.id)) {
        spouse.spouses.push({ id: n.id, type: s.type });
      }
    }
  }

  // 5) Sibling symmetry. If A lists B as sibling, B should list A. But
  //    also siblings should share at least one parent — calcTree skips
  //    sibling edges that don't match an ancestral Family. We can drop
  //    sibling edges that are inconsistent; safer than adding them.
  for (const n of rtNodes) {
    n.siblings = n.siblings.filter((s) => {
      const sib = byId.get(s.id);
      if (!sib) return false;
      const nParentIds = new Set(n.parents.map((p) => p.id));
      return sib.parents.some((p) => nParentIds.has(p.id));
    });
  }
  for (const n of rtNodes) {
    for (const s of n.siblings) {
      const sib = byId.get(s.id);
      if (!sib) continue;
      if (!sib.siblings.some((x) => x.id === n.id)) {
        sib.siblings.push({ id: n.id, type: s.type });
      }
    }
  }

  let tree;
  try {
    tree = calcTree(rtNodes as unknown as readonly RTNode[], {
      rootId: layoutRootId,
    });
  } catch (err) {
    if (process.env.DEBUG_CALCTREE) {
      console.error("calcTree threw:", (err as Error).message);
      console.error((err as Error).stack?.split("\n").slice(0, 8).join("\n"));
    }
    // calcTree failed at this cap. Returning null lets the outer retry
    // ladder try a smaller window. Final ladder entry returning null
    // produces an empty layout via the wrapper.
    void err;
    return null;
  }

  // ── Phase 5: grid → pixels, dedupe by id ─────────────────────────
  const positions = new Map<string, { x: number; y: number }>();
  const nodes: Array<{ id: string; x: number; y: number }> = [];
  for (const n of tree.nodes) {
    if (positions.has(n.id)) continue;
    const x = n.left * HALF_W + CARD_OFFSET_X;
    const y = n.top * HALF_H + CARD_OFFSET_Y;
    positions.set(n.id, { x, y });
    nodes.push({ id: n.id, x, y });
  }

  return {
    nodes,
    connectors: tree.connectors,
    width: CARD_W,
    height: CARD_H,
    canvasWidth: tree.canvas.width * HALF_W,
    canvasHeight: tree.canvas.height * HALF_H,
  };
}

function genderFor(p: TreePerson): Gender {
  return p.gender === "V" ? "female" : "male"; // relatives-tree needs binary
}

// Half-slot unit helpers exposed for the connector renderer.
export const LAYOUT_UNITS = { HALF_W, HALF_H };
