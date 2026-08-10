import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { makeV5PlacementDiag, placeV5 } from "../placement-v5";
import type { V5PlacementDiag } from "../placement-v5";
import { SLOT } from "../types";
import type { LineageRole } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  deepPedigree,
  cousins,
  cycle,
  childlessAncestorSibling,
  focalWithTwoSiblings,
  widePaternalSide,
  orphanStackBetweenFamilies,
  secondMarriage,
  thirdMarriage,
  cousinSpouseInAncestorRow,
  focalSiblingWithSpouse,
  nestedOddParityStrip,
  crossGenSpouseFallback,
  wideCoupleAfterLeafSibling,
  childrenByTwoMarriages,
  twoMarriagesWithDates,
  twoMarriagesChildBirthFallback,
  ancestorSecondMarriage,
  cousinOddParityStrip,
  collapsedSiblingBranch,
  selfPartnerEdge,
  cousinSubtreeReentry,
  mirroredCousinStrips,
  FIXTURE_REGISTRY,
  fixturePairsFor,
} from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;
const TIGHT_DIST = SLOT.SLOT_W + SLOT.SIB_GAP;
// The half-slot snap can move a conflict-displaced unit by up to 65 px;
// anything within this is "centered" for certificate purposes.
const SNAP_TOL = SLOT.SLOT_W / 4 + 1; // 66

// LEGACY layering (Kahn longest-path — assignGenerations without a
// focal). Every test that predates V5.1 uses this and must keep using
// it: Kahn is root-anchored and non-negative while the production BFS
// is signed, and the two maps are NOT interchangeable — on
// `orphanStackBetweenFamilies` they differ structurally (Kahn splits
// both grandparent couples across rows) and `cycle` stacks under one
// and not the other. Switching this helper would silently rewrite what
// those regressions assert.
function placement(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal);
  return { positions, gen, roles };
}

// PRODUCTION layering (focal-anchored BFS — what computePedigreeLayoutV3
// actually runs, index.ts:287, matching pipeline-v5.test.ts). Every
// V5.1 invariant is layering-sensitive, because spouse gens come from
// layering's first-partner-wins pass; asserting them under a gen map
// production never produces would prove nothing about production.
// All NEW tests use this.
function placementProd(
  fx: { indexes: TreeIndexes; focal: string },
  diag?: V5PlacementDiag
) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed, fx.focal);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal, diag);
  return { positions, gen, roles };
}

// NO-OVERLAP: adjacent same-row cards are never closer than SLOT_W.
// (V4 additionally asserted tightness == SLOT_W; V5 deliberately opens
// gaps when centering demands it — see checkJustifiedGaps.)
function checkNoOverlap(positions: Map<string, { x: number; y: number }>): void {
  const byY = new Map<number, number[]>();
  for (const [, pos] of positions) {
    const arr = byY.get(pos.y);
    if (arr) arr.push(pos.x);
    else byY.set(pos.y, [pos.x]);
  }
  for (const [, xs] of byY) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      const d = xs[i] - xs[i - 1];
      expect(
        d,
        `adjacent cards overlap: delta ${d} < ${SLOT.SLOT_W}`
      ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }
}

// PARENT-CENTERED (monotonic): units sorted by desired bbox-center
// must remain non-decreasing in actual x. PAV preserves order by
// construction, so for V5 this is a theorem — but keep asserting it.
function checkParentCentered(
  positions: Map<string, { x: number; y: number }>,
  indexes: TreeIndexes
): void {
  const byY = new Map<number, Array<{ id: string; pos: { x: number; y: number } }>>();
  for (const [id, pos] of positions) {
    const arr = byY.get(pos.y);
    if (arr) arr.push({ id, pos });
    else byY.set(pos.y, [{ id, pos }]);
  }
  for (const [, arr] of byY) {
    arr.sort((a, b) => a.pos.x - b.pos.x);
    const desiredCenters: { id: string; desired: number; actual: number }[] = [];
    for (const { id, pos } of arr) {
      const children = (indexes.childrenOf.get(id) ?? []).filter((c) =>
        positions.has(c)
      );
      if (children.length === 0) continue;
      let bboxMin = Infinity;
      let bboxMax = -Infinity;
      for (const cid of children) {
        const cp = positions.get(cid)!;
        const c = cp.x + HALF;
        if (c < bboxMin) bboxMin = c;
        if (c > bboxMax) bboxMax = c;
      }
      desiredCenters.push({
        id,
        desired: (bboxMin + bboxMax) / 2,
        actual: pos.x + HALF,
      });
    }
    desiredCenters.sort((a, b) => a.desired - b.desired);
    for (let i = 1; i < desiredCenters.length; i++) {
      expect(
        desiredCenters[i].actual,
        `${desiredCenters[i].id} actual ${desiredCenters[i].actual} should be >= ${desiredCenters[i - 1].id} actual ${desiredCenters[i - 1].actual} (monotonic w.r.t. desired-center order)`
      ).toBeGreaterThanOrEqual(desiredCenters[i - 1].actual);
    }
  }
}

// JUSTIFIED-GAP CERTIFICATE (the PAV optimality property that replaces
// V4's compactness assertion): every ancestor unit is either centered
// over its placed children (within snap tolerance), or displaced —
// and a displaced unit must be flush-CHAINED, on the side it was
// pushed from, to a unit that actually anchors somewhere (has placed
// children). A unit pushed left of its desired center is in a PAV
// block with a real anchor to its right; symmetrically for right.
// Merely touching SOME card is not enough: ε-weight orphan followers
// are flush with their anchor by construction, so a chain consisting
// only of orphans proves nothing — the walk must reach a card whose
// person has placed children before the flush chain breaks.
//
// Units are reconstructed from data: couples = same-row partner pairs
// sharing a placed child; the rest are singles. Only pure-ancestor
// units are checked — ancestor-siblings are ε-weight followers and
// cousins/descendants use the R-T pass, both exempt (as in the V4
// suite).
function checkJustifiedGaps(
  positions: Map<string, { x: number; y: number }>,
  indexes: TreeIndexes,
  roles: Map<string, LineageRole>
): void {
  const isAncestor = (id: string) => roles.get(id)?.kind === "ancestor";

  const rowsCards = new Map<number, Map<number, string>>();
  for (const [id, pos] of positions) {
    const m = rowsCards.get(pos.y);
    if (m) m.set(pos.x, id);
    else rowsCards.set(pos.y, new Map([[pos.x, id]]));
  }

  const hasPlacedKids = (pid: string) =>
    (indexes.childrenOf.get(pid) ?? []).some((c) => positions.has(c));

  const seen = new Set<string>();
  for (const [id, pos] of positions) {
    if (!isAncestor(id) || seen.has(id)) continue;

    // Couple detection: adjacent same-row partner sharing a placed kid.
    let mate: string | undefined;
    for (const p of indexes.partnersOf.get(id) ?? []) {
      const pp = positions.get(p);
      if (!pp || pp.y !== pos.y || !isAncestor(p)) continue;
      const aKids = indexes.childrenOf.get(id) ?? [];
      const bKids = new Set(indexes.childrenOf.get(p) ?? []);
      if (aKids.some((k) => bKids.has(k) && positions.has(k))) {
        mate = p;
        break;
      }
    }

    const memberIds = mate !== undefined ? [id, mate] : [id];
    for (const m of memberIds) seen.add(m);

    const kids = new Set<string>();
    for (const m of memberIds) {
      for (const c of indexes.childrenOf.get(m) ?? []) {
        if (positions.has(c)) kids.add(c);
      }
    }
    if (kids.size === 0) continue;

    let min = Infinity;
    let max = -Infinity;
    for (const k of kids) {
      const c = positions.get(k)!.x + HALF;
      if (c < min) min = c;
      if (c > max) max = c;
    }
    const desired = (min + max) / 2;

    const memberXs = memberIds.map((m) => positions.get(m)!.x).sort((a, b) => a - b);
    const actual =
      memberIds.length === 2
        ? (memberXs[0] + HALF + memberXs[1] + HALF) / 2
        : memberXs[0] + HALF;

    const dev = actual - desired;
    if (Math.abs(dev) <= SNAP_TOL) continue;

    const rowMap = rowsCards.get(pos.y)!;
    // Walk the flush chain from the unit's outer edge in `dir` until a
    // card with placed children is found (justifies the displacement)
    // or the chain breaks (unjustified).
    const chainReachesAnchor = (edgeX: number, dir: 1 | -1): boolean => {
      let x = edgeX + dir * SLOT.SLOT_W;
      while (rowMap.has(x)) {
        if (hasPlacedKids(rowMap.get(x)!)) return true;
        x += dir * SLOT.SLOT_W;
      }
      return false;
    };
    const leftEdge = memberXs[0];
    const rightEdge = memberXs[memberXs.length - 1];

    if (dev < 0) {
      expect(
        chainReachesAnchor(rightEdge, 1),
        `${memberIds.join("+")} sits ${-dev}px left of its kids' bbox center but its right flush chain reaches no anchoring unit — unjustified gap`
      ).toBe(true);
    } else {
      expect(
        chainReachesAnchor(leftEdge, -1),
        `${memberIds.join("+")} sits ${dev}px right of its kids' bbox center but its left flush chain reaches no anchoring unit — unjustified gap`
      ).toBe(true);
    }
  }
}

function checkAll(fx: { indexes: TreeIndexes; focal: string }) {
  const { positions, roles } = placement(fx);
  checkNoOverlap(positions);
  checkParentCentered(positions, fx.indexes);
  checkJustifiedGaps(positions, fx.indexes, roles);
  return positions;
}

test("nuclear: every person placed, parents centered over children", () => {
  const fx = nuclearFamily();
  const positions = checkAll(fx);
  for (const id of ["F", "S", "P1", "P2"]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
});

test("3-gen: 4 grandparents above 2 parents above focal", () => {
  const fx = threeGenPedigree();
  const positions = checkAll(fx);
  for (const id of ["F", "Dad", "Mom", "GP1", "GP2", "GM1", "GM2"]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }

  // Dad and Mom at same y, adjacent (couples are atomic units)
  const dad = positions.get("Dad")!;
  const mom = positions.get("Mom")!;
  expect(dad.y).toBe(mom.y);
  expect(Math.abs(mom.x - dad.x)).toBe(TIGHT_DIST);
});

test("cousins: ancestor-siblings adjacent to spine, cousins under them", () => {
  const fx = cousins();
  const { positions, roles } = placement(fx);
  for (const id of [
    "F",
    "Dad",
    "Mom",
    "GP1",
    "GP2",
    "GM1",
    "GM2",
    "PUncle",
    "MAunt",
    "PCousin1",
    "PCousin2",
    "MCousin1",
    "MCousin2",
  ]) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
  checkNoOverlap(positions);
  checkJustifiedGaps(positions, fx.indexes, roles);
  // Uncle sits immediately left of the parent couple; aunt immediately
  // right (adjacent to the spine, the professional convention).
  const dad = positions.get("Dad")!;
  const mom = positions.get("Mom")!;
  expect(positions.get("PUncle")!.x).toBe(dad.x - SLOT.SLOT_W);
  expect(positions.get("MAunt")!.x).toBe(mom.x + SLOT.SLOT_W);
});

test("deep: every person on both lineages placed, no overlaps", () => {
  const fx = deepPedigree();
  const positions = checkAll(fx);
  for (const id of fx.indexes.personById.keys()) {
    expect(positions.has(id), `${id} should be placed`).toBe(true);
  }
});

test("cycle: adversarial parent-cycle does not crash or lose anyone", () => {
  const fx = cycle();
  const { positions } = placement(fx);
  expect(positions.has("A")).toBe(true);
  expect(positions.has("B")).toBe(true);
  // No overlap assertion: the cycle corrupts the gen map (both end up
  // at gen 0), so BOTH placements (V4 and V5, identically) stack the
  // pair at the same slot and rely on the pipeline's resolveCollisions
  // belt-and-suspenders pass. Asserting placement-level separation
  // here would demand more than V4 ever guaranteed.
});

test("determinism: two runs produce identical positions", () => {
  for (const [, make] of fixturePairsFor("determinism")) {
    const a = placement(make()).positions;
    const b = placement(make()).positions;
    expect(a.size).toBe(b.size);
    for (const [id, pa] of a) {
      const pb = b.get(id)!;
      expect(pb, `${id} placed in both runs`).toBeDefined();
      expect(pa.x, `${id} x deterministic`).toBe(pb.x);
      expect(pa.y, `${id} y deterministic`).toBe(pb.y);
    }
  }
});

test("half-slot grid alignment on every fixture (crisp-zoom guard)", () => {
  // Integer-ness alone would be a tautology — placeV5 ends with a
  // defensive roundPx pass that forces integers no matter what the
  // solver produced. The real claim is the 130px half-slot grid: the
  // solver + snap must land every card on it natively (a card off the
  // grid breaks edge-routing's trunk/drop x-arithmetic), and ROW_H
  // keeps y on its own grid.
  for (const [name, make] of fixturePairsFor("grid")) {
    const { positions } = placement(make());
    for (const [rawId, p] of positions) {
      const id = `${name}/${rawId}`;
      // Math.abs: a negative multiple's remainder is -0, which toBe
      // (Object.is) would treat as different from +0.
      expect(
        Math.abs(p.x % HALF),
        `${id}.x=${p.x} on the 130px half-slot grid`
      ).toBe(0);
      expect(
        Math.abs(p.y % SLOT.ROW_H),
        `${id}.y=${p.y} on the row grid`
      ).toBe(0);
    }
  }
});

test("couples are atomic: partners sharing a placed child sit exactly adjacent", () => {
  for (const [name, make] of fixturePairsFor("atomicity")) {
    const fx = make();
    const { positions } = placement(fx);
    const checked = new Set<string>();
    for (const [a, partners] of fx.indexes.partnersOf) {
      for (const b of partners) {
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (checked.has(key)) continue;
        checked.add(key);
        const pa = positions.get(a);
        const pb = positions.get(b);
        if (!pa || !pb || pa.y !== pb.y) continue;
        const aKids = fx.indexes.childrenOf.get(a) ?? [];
        const bKids = new Set(fx.indexes.childrenOf.get(b) ?? []);
        if (!aKids.some((k) => bKids.has(k) && positions.has(k))) continue;
        expect(
          Math.abs(pa.x - pb.x),
          `${name}: couple ${a}+${b} must be exactly adjacent`
        ).toBe(TIGHT_DIST);
      }
    }
  }
});

// Regression — screenshot 1.19.png (ported from V4 suite).
test("1.19 regression: childless ancestor-sibling does not misalign focal-line ancestor", () => {
  const fx = childlessAncestorSibling();
  const { positions } = placement(fx);

  const F = positions.get("F")!;
  const A = positions.get("A")!;
  expect(
    A.x + HALF,
    `A's center (${A.x + HALF}) should equal F's center (${F.x + HALF})`
  ).toBe(F.x + HALF);

  const P1 = positions.get("P1")!;
  const P2 = positions.get("P2")!;
  const C = positions.get("C")!;
  const coupleMidpoint = (P1.x + HALF + P2.x + HALF) / 2;
  const kidsBboxCenter = ((A.x + HALF) + (C.x + HALF)) / 2;
  expect(
    coupleMidpoint,
    `Couple midpoint (${coupleMidpoint}) should equal kids' bbox center (${kidsBboxCenter})`
  ).toBe(kidsBboxCenter);
});

// Regression — screenshot 1.20.png (ported from V4 suite).
test("1.20 regression: focal-line ancestors centered over focal even with siblings", () => {
  const fx = focalWithTwoSiblings();
  const { positions } = placement(fx);

  const F = positions.get("F")!;
  const P1 = positions.get("P1")!;
  const P2 = positions.get("P2")!;
  const coupleMidpoint = (P1.x + HALF + P2.x + HALF) / 2;
  expect(
    coupleMidpoint,
    `Parent couple midpoint (${coupleMidpoint}) should equal F's center (${F.x + HALF})`
  ).toBe(F.x + HALF);
});

// Regression — adversarial-review finding: a stack of childless
// ancestor-siblings between two families must hug its via-sibling's
// unit (A2), not whatever unit happens to be nearest in the frozen
// order. A proximity-based anchor scan glued the stack's far members
// to the unrelated A1 couple, tearing the sibling group apart.
test("orphan stacks anchor to their via unit, not the nearest unit", () => {
  const fx = orphanStackBetweenFamilies();
  const { positions } = placement(fx);

  const a2a = positions.get("A2a")!;
  // Left-side orphans stack outward from the A2 couple's left edge in
  // reverse-alphabetical order: S4 flush against A2a, S1 furthest out.
  for (let i = 1; i <= 4; i++) {
    const s = positions.get(`S${i}`)!;
    expect(s.y, `S${i} in A2a's row`).toBe(a2a.y);
    expect(
      s.x,
      `S${i} flush in the stack against A2a (no split toward A1)`
    ).toBe(a2a.x - (5 - i) * SLOT.SLOT_W);
  }
});

// Regression — screenshot 1.122.png. UN-SKIPPED: this is the V5
// acceptance test. V4's shift-cascade could not converge on
// asymmetric sibling counts; the PAV row solver handles it exactly —
// P3+P4's desired center is feasible against P1+P2, so both couples
// land exactly centered, with an honest 130px gap between them.
test("1.122 regression (SOLVED by V5): wide-side grandparents centered over their full kids' bbox", () => {
  const fx = widePaternalSide();
  const { positions } = placement(fx);

  const D = positions.get("D")!;
  const DS1 = positions.get("DS1")!;
  const DS2 = positions.get("DS2")!;
  const P3 = positions.get("P3")!;
  const P4 = positions.get("P4")!;

  const coupleMidpoint = (P3.x + HALF + P4.x + HALF) / 2;
  const kidsCenters = [D, DS1, DS2].map((p) => p.x + HALF);
  const kidsBbox = (Math.min(...kidsCenters) + Math.max(...kidsCenters)) / 2;
  expect(
    coupleMidpoint,
    `P3+P4 couple midpoint (${coupleMidpoint}) should equal kids bbox center (${kidsBbox})`
  ).toBe(kidsBbox);

  // The maternal couple must ALSO be exactly centered over its kids.
  const M = positions.get("M")!;
  const MS = positions.get("MS")!;
  const P1 = positions.get("P1")!;
  const P2 = positions.get("P2")!;
  const mMid = (P1.x + HALF + P2.x + HALF) / 2;
  const mKids = [M, MS].map((p) => p.x + HALF);
  const mBbox = (Math.min(...mKids) + Math.max(...mKids)) / 2;
  expect(
    mMid,
    `P1+P2 couple midpoint (${mMid}) should equal kids bbox center (${mBbox})`
  ).toBe(mBbox);
});

// ─────────────────────────────────────────────────────────────────────
// V5.1 — children centered under their parents on descendant, focal
// and cousin rows. Everything below uses `placementProd` (focal-BFS
// layering): these invariants are layering-sensitive, because a
// spouse's gen comes from layering's first-partner-wins pass, and
// asserting them under a gen map production never produces would prove
// nothing about production.
// ─────────────────────────────────────────────────────────────────────

/** One rendered trunk-and-bus family, reconstructed the way
 *  edge-routing will reconstruct it (edge-routing.ts:259-269): placed
 *  parents only, lexicographic sort, capped at 2. Deriving it from the
 *  same rule rather than from placement's own bookkeeping is the point
 *  — it is what the user actually sees. */
interface RenderedFamily {
  key: string;
  parents: string[];
  children: string[];
  /** Trunk x: couple midpoint, or the lone placed parent's center. */
  trunk: number;
  /** Bus center: midpoint of the first and last child card centers. */
  kidsCenter: number;
}

function renderedFamilies(
  positions: Map<string, { x: number; y: number }>,
  indexes: TreeIndexes
): RenderedFamily[] {
  const byParents = new Map<string, { parents: string[]; children: string[] }>();
  for (const [childId] of positions) {
    const parentsAll = (indexes.parentsOf.get(childId) ?? []).filter((p) =>
      positions.has(p)
    );
    if (parentsAll.length === 0) continue;
    const parents =
      parentsAll.length > 2
        ? parentsAll.slice().sort().slice(0, 2)
        : parentsAll.slice().sort();
    const key = parents.join("|");
    const group = byParents.get(key);
    if (group) group.children.push(childId);
    else byParents.set(key, { parents, children: [childId] });
  }

  const out: RenderedFamily[] = [];
  for (const [key, { parents, children }] of byParents) {
    const centers = parents.map((p) => positions.get(p)!.x + HALF);
    const trunk =
      centers.length === 1 ? centers[0] : (centers[0] + centers[1]) / 2;
    const kidCenters = children.map((c) => positions.get(c)!.x + HALF);
    const kidsCenter =
      (Math.min(...kidCenters) + Math.max(...kidCenters)) / 2;
    out.push({ key, parents, children, trunk, kidsCenter });
  }
  return out;
}

/**
 * The families the V5.1 centering invariant actually covers, plus the
 * reason each excluded family is out. The exclusions are not
 * convenience — each names a residual class the design knowingly
 * accepts, and lumping them in would either weaken the bound to
 * meaninglessness or assert something false:
 *
 *  • families whose CHILDREN are ancestors / ancestor-siblings / the
 *    focal — those rows belong to V5's PAV solver, which is allowed to
 *    open justified gaps and has its own certificate
 *    (checkJustifiedGaps). Scoping on the child side rather than the
 *    parent side matters: a great-uncle sits IN an ancestor row but his
 *    cousin children are placed by this pass, and that family is
 *    exactly the Case D defect.
 *  • multi-family parents — a blood card with several partners has ONE
 *    degree of freedom and several trunks 260 px apart. Exact centering
 *    of all of them is geometrically impossible under couple atomicity;
 *    the weighted mean minimises the residual and M6 owns the rest.
 *  • an out-of-unit placed co-parent (intermarriage) — the real trunk
 *    is a cross-unit midpoint that no single unit can center against,
 *    so placement anchors on the blood card by design.
 *  • cousin subtrees the collision dodge moved — their parent is pinned
 *    in an already-solved, snapped ancestor row, so the block
 *    physically cannot be centered. `cousinDodgePx` quantifies it.
 */
function centeringCoveredFamilies(
  positions: Map<string, { x: number; y: number }>,
  indexes: TreeIndexes,
  roles: Map<string, LineageRole>,
  diag: V5PlacementDiag
): RenderedFamily[] {
  const dodgedRoots = new Set<string>();
  for (const [root, dx] of diag.cousinDodgePx) {
    if (dx !== 0) dodgedRoots.add(root);
  }
  // The dodged subtree's ROOT family is the one that loses centering:
  // the ancestor-sibling is pinned in a solved row while their whole
  // child block was pushed right. Families deeper inside the block stay
  // centered — a whole-block translation is centering-invariant — so
  // only the root and its cousins are exempt.
  const inDodgedSubtree = (id: string): boolean => {
    if (dodgedRoots.size === 0) return false;
    if (dodgedRoots.has(id)) return true; // the dodged subtree's own root
    let role = roles.get(id);
    if (role?.kind === "spouse") role = roles.get(role.of);
    return role?.kind === "cousin" && dodgedRoots.has(role.via);
  };

  // A person reachable as a descendant of one of their own siblings is
  // placed by that sibling's recursion, not by this family's vote.
  const placedElsewhere = (id: string): boolean => {
    const parents = (indexes.parentsOf.get(id) ?? []).filter((p) =>
      positions.has(p)
    );
    return parents.some((p) =>
      parents.some(
        (q) => q !== p && (indexes.parentsOf.get(p) ?? []).includes(q)
      )
    );
  };

  // A parent appears in more than one rendered family → multi-partner.
  const familyCountOf = new Map<string, number>();
  const all = renderedFamilies(positions, indexes);
  for (const fam of all) {
    for (const p of fam.parents) {
      familyCountOf.set(p, (familyCountOf.get(p) ?? 0) + 1);
    }
  }

  return all.filter((fam) => {
    // Only families this pass actually places: descendants (M1) and
    // cousins (M3). Anything else is the PAV row solver's.
    const ownedHere = fam.children.every((c) => {
      const kind = roles.get(c)?.kind;
      return kind === "descendant" || kind === "cousin";
    });
    if (!ownedHere) return false;
    if (fam.parents.some((p) => (familyCountOf.get(p) ?? 0) > 1)) return false;
    if (fam.parents.some(inDodgedSubtree)) return false;
    // A child placed by some OTHER path (pedigree collapse: it is also
    // a descendant of an earlier sibling) is degenerate — placement
    // deliberately leaves it where it was and drops it from this
    // family's vote, while edge-routing still draws it on this bus. The
    // trunk therefore cannot be centered on it, by design.
    if (fam.children.some(placedElsewhere)) return false;
    if (fam.parents.length === 1) return true;
    // Two parents: exactly one must be the other's absorbed spouse.
    const [a, b] = fam.parents;
    const ra = roles.get(a);
    const rb = roles.get(b);
    return (
      (ra?.kind === "spouse" && ra.of === b) ||
      (rb?.kind === "spouse" && rb.of === a)
    );
  });
}

// The fixtures whose child strips are all-leaf (or nested even-parity),
// where centering is not merely bounded but EXACT. Root centers on a
// leaf strip sit at leftX + 130 + 260i, so their first+last sum is
// always an even multiple of 130 and the always-snap-130 policy costs
// nothing. `nestedOddParityStrip` is deliberately NOT here — it is the
// counter-example that keeps this claim honest.
//
// `focalSiblingWithSpouse` is absent on purpose: its only family is
// the parent couple over [focal + ancestor-siblings], which the PAV
// solver owns, so it has no family this invariant covers. Its own
// left-walk test below is what guards it.
// Resolved through the registry by name, with a throw on a miss —
// a bare list of imported makers is the exact drift class the M0a
// consolidation exists to kill, and this file should not reintroduce
// one just because the subset is curated.
const EXACTLY_CENTERED_FIXTURES = [
  "descendantWithSpouse",
  "twoAdjacentDescendantFamilies",
  "secondMarriage",
  "thirdMarriage",
  "cousinSpouseInAncestorRow",
  "intermarriage",
  "wideCoupleAfterLeafSibling",
].map((name) => {
  const entry = FIXTURE_REGISTRY.find((f) => f.name === name);
  if (!entry) {
    throw new Error(`unknown fixture in EXACTLY_CENTERED_FIXTURES: ${name}`);
  }
  return [entry.name, entry.make] as const;
});

test("V5.1 invariant: descendant-row trunks sit on their children's center (≤ 65px)", () => {
  let checked = 0;
  for (const [name, make] of fixturePairsFor("pipeline")) {
    const fx = make();
    const diag = makeV5PlacementDiag();
    const { positions, roles } = placementProd(fx, diag);
    const covered = centeringCoveredFamilies(positions, fx.indexes, roles, diag);
    for (const fam of covered) {
      checked++;
      const dev = Math.abs(fam.trunk - fam.kidsCenter);
      expect(
        dev,
        `${name}: family ${fam.key} trunk at ${fam.trunk} but children ` +
          `[${fam.children.join(",")}] center at ${fam.kidsCenter} (off by ${dev})`
      ).toBeLessThan(SNAP_TOL);
    }
  }
  // Coverage guard: an invariant that silently covers nothing is worse
  // than no invariant, because it reads as a passing gate. 17 families
  // across the registry today; the floor only ever moves up as
  // fixtures are added.
  expect(checked, "families covered by the centering invariant").toBeGreaterThanOrEqual(17);
});

test("V5.1 invariant: exact centering on even-parity child strips", () => {
  for (const [name, make] of EXACTLY_CENTERED_FIXTURES) {
    const fx = make();
    const diag = makeV5PlacementDiag();
    const { positions, roles } = placementProd(fx, diag);
    const covered = centeringCoveredFamilies(positions, fx.indexes, roles, diag);
    expect(covered.length, `${name}: has covered families`).toBeGreaterThan(0);
    for (const fam of covered) {
      expect(
        fam.trunk,
        `${name}: family ${fam.key} trunk must sit EXACTLY on its ` +
          `children's center (children [${fam.children.join(",")}])`
      ).toBe(fam.kidsCenter);
    }
  }
});

test("V5.1: the odd-parity strip lands exactly one half-grid off, never more", () => {
  // The one honest residual of the always-snap-130 policy. Asserting
  // the EXACT value (not just "≤ 65") means a future change that
  // quietly grows it — or that abandons the snap and drifts off the
  // grid — fails here rather than shipping.
  const fx = nestedOddParityStrip();
  const diag = makeV5PlacementDiag();
  const { positions, roles } = placementProd(fx, diag);
  const covered = centeringCoveredFamilies(positions, fx.indexes, roles, diag);
  const devs = covered.map((f) => Math.abs(f.trunk - f.kidsCenter)).sort();
  expect(devs.length).toBeGreaterThan(0);
  expect(Math.max(...devs), "worst residual is exactly one half-grid").toBe(
    SLOT.SLOT_W / 4
  );
  for (const [id, p] of positions) {
    expect(Math.abs(p.x % HALF), `${id}.x=${p.x} still on the 130 grid`).toBe(0);
  }
});

test("V5.1: spouses join their partner's unit as [s2…sk, blood, s1]", () => {
  // Reproduces the geometry legacy placeSpouses converged on: sort
  // alphabetically, first spouse RIGHT of blood, later ones inserted
  // LEFT and pushing earlier left spouses outward. Getting this order
  // wrong is invisible for k ≤ 2 and silently rewrites production
  // geometry for k ≥ 3, which is why both are pinned.
  const second = placementProd(secondMarriage()).positions;
  const row2 = ["SB", "D", "SA"].map((id) => second.get(id)!.x);
  expect(row2, "[SB, D, SA] left-to-right, one slot apart").toEqual([
    row2[0],
    row2[0] + SLOT.SLOT_W,
    row2[0] + 2 * SLOT.SLOT_W,
  ]);

  const third = placementProd(thirdMarriage()).positions;
  const row3 = ["SB", "SC", "D", "SA"].map((id) => third.get(id)!.x);
  expect(row3, "[SB, SC, D, SA] left-to-right, one slot apart").toEqual([
    row3[0],
    row3[0] + SLOT.SLOT_W,
    row3[0] + 2 * SLOT.SLOT_W,
    row3[0] + 3 * SLOT.SLOT_W,
  ]);
  // All four share the blood card's row even though k=3 spouses can
  // inherit different gens.
  const y = third.get("D")!.y;
  for (const id of ["SA", "SB", "SC"]) {
    expect(third.get(id)!.y, `${id} on the blood card's row`).toBe(y);
  }
});

test("V5.1: dated spouses sort chronologically — earliest marriage LEFT, latest RIGHT", () => {
  // Companion to the [s2…sk, blood, s1] test above: that one proves the
  // sort RUNS (undated arrays land in ascending-id order); this one
  // proves it actually reads marriage-order.ts's dates. `SA` sorts
  // AFTER `SB` by id, so an id-based fallback would put SB left / SA
  // right — the opposite of what the dates (SA married 1973, SB
  // married 2004) demand. See marriage-order.ts and the Opa Tjeerd plan.
  const { positions } = placementProd(twoMarriagesWithDates());
  const row = ["SA", "D", "SB"].map((id) => positions.get(id)!.x);
  expect(row, "[SA (1973), D, SB (2004)] left-to-right, one slot apart").toEqual([
    row[0],
    row[0] + SLOT.SLOT_W,
    row[0] + 2 * SLOT.SLOT_W,
  ]);
});

test("V5.1: undated spouses fall back to the eldest shared child's birth", () => {
  const { positions } = placementProd(twoMarriagesChildBirthFallback());
  const row = ["SA", "D", "SB"].map((id) => positions.get(id)!.x);
  expect(
    row,
    "[SA (K1 b.1976), D, SB (K3 b.2004)] left-to-right, one slot apart"
  ).toEqual([row[0], row[0] + SLOT.SLOT_W, row[0] + 2 * SLOT.SLOT_W]);
});

test("V5.1: a wider-than-its-children couple never overhangs its left sibling", () => {
  // The left-bound reclaim. Exact centering puts a unit's left edge
  // LEFT of its allotted leftX whenever the unit is wider than its
  // child strip — the DOMINANT Case A shape, a couple with one child,
  // not an exotic one. Folding the unit's extent into the returned
  // range only protects the NEXT sibling; without the reclaim this
  // lands on top of the sibling already placed.
  //
  // `wideCoupleAfterLeafSibling`, NOT the two-family fixture: there
  // every unit lands exactly on its cursor, so the deficit is never
  // positive and deleting the reclaim leaves the suite green. Here B's
  // 2-slot unit sits over a 1-slot child strip in a non-first sibling
  // slot, which is the shape that actually needs it — B would land at
  // 130 and overlap A at 0.
  const fx = wideCoupleAfterLeafSibling();
  const { positions } = placementProd(fx);
  expect(positions.get("A")!.x, "leaf sibling holds its slot").toBe(0);
  expect(positions.get("B")!.x, "wide couple reclaimed to the flush cursor").toBe(
    SLOT.SLOT_W
  );
  expect(positions.get("BS")!.x).toBe(2 * SLOT.SLOT_W);
  const byRow = new Map<number, number[]>();
  for (const [, p] of positions) {
    const arr = byRow.get(p.y);
    if (arr) arr.push(p.x);
    else byRow.set(p.y, [p.x]);
  }
  for (const [y, xs] of byRow) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(
        xs[i] - xs[i - 1],
        `row y=${y}: cards at ${xs[i - 1]} and ${xs[i]} overlap`
      ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
    }
  }
});

test("V5.1 canary: Step 7 has nothing left to do on well-formed data", () => {
  // The whole point of M1–M3. If the fallback fires, some spouse class
  // is still being inserted into a solved row — which is the bug this
  // work removes, not a cosmetic detail. Both halves matter: new keys
  // are spouses it placed, x-changes to existing keys are the cards it
  // shoved aside, and only the second one can see the damage.
  for (const [name, make] of fixturePairsFor("diagCanary")) {
    const diag = makeV5PlacementDiag();
    placementProd(make(), diag);
    expect(
      diag.fallbackSpouseIds,
      `${name}: Step 7 placed spouses that unit formation should have absorbed`
    ).toEqual([]);
    expect(
      diag.fallbackShifts.count,
      `${name}: Step 7 shifted ${diag.fallbackShifts.count} already-placed cards`
    ).toBe(0);
  }
});

test("V5.1 canary detects a real Step-7 leftover (negative control)", () => {
  // Without this, the canary above could be passing because the
  // instrument is broken rather than because the fallback is idle.
  // `Sp` is married to Anc but inherits Ch's gen (layering takes
  // partnerGens[0]), so buildRow's own-gen filter refuses it and no
  // unit pass owns it — a genuine, documented fallback case.
  const diag = makeV5PlacementDiag();
  placementProd(crossGenSpouseFallback(), diag);
  expect(diag.fallbackSpouseIds).toEqual(["Sp"]);
  // …and it damages the solved row on its way in: Unc, already placed
  // and snapped by the ancestor solver, gets shoved a full slot.
  expect(diag.fallbackShifts.count).toBe(1);
  expect(diag.fallbackShifts.maxAbsDx).toBe(SLOT.SLOT_W);
  expect([...diag.fallbackShifts.byRow]).toEqual([[-SLOT.ROW_H, 1]]);
});

test("V5.1 diag: every cousin-subtree placer reports its dodge", () => {
  // Coverage guard for `cousinDodgePx`. Zero entries are recorded on
  // purpose: "no entry" and "dodge of 0" mean very different things
  // when reading a real-tree diag dump, and only the second one is
  // evidence that a block was free to center.
  for (const [name, make] of fixturePairsFor("pipeline")) {
    const fx = make();
    const diag = makeV5PlacementDiag();
    const { positions, roles } = placementProd(fx, diag);
    for (const [id, role] of roles) {
      if (role.kind !== "ancestor-sibling" || !positions.has(id)) continue;
      const placedCousinKids = (fx.indexes.childrenOf.get(id) ?? []).filter(
        (c) => positions.has(c) && roles.get(c)?.kind === "cousin"
      );
      if (placedCousinKids.length === 0) continue;
      expect(
        diag.cousinDodgePx.has(id),
        `${name}: ${id} placed a cousin subtree but reported no dodge entry`
      ).toBe(true);
    }
  }
});

test("V5.1: Case D — a cousin's spouse no longer shifts the solved ancestor row", () => {
  const fx = cousinSpouseInAncestorRow();
  const diag = makeV5PlacementDiag();
  const { positions } = placementProd(fx, diag);

  // The dodge must not bind, or "centered" would be vacuous here.
  expect(diag.cousinDodgePx.get("GUnc"), "GUnc's subtree was free to center").toBe(0);

  // The great-uncle COUPLE's midpoint — not his card center, which is
  // what legacy anchored on — sits exactly on his child's card center.
  const gUnc = positions.get("GUnc")!;
  const gUncS = positions.get("GUncS")!;
  const cous = positions.get("Cous")!;
  const coupleMid = (gUnc.x + HALF + gUncS.x + HALF) / 2;
  expect(
    coupleMid,
    `GUnc+GUncS midpoint (${coupleMid}) should equal Cous's center (${cous.x + HALF})`
  ).toBe(cous.x + HALF);

  // The PAV-solved parents keep their exact centering on focal: Step 7
  // used to shove this whole row sideways to open a slot for CousS.
  const dad = positions.get("Dad")!;
  const mom = positions.get("Mom")!;
  const f = positions.get("F")!;
  expect((dad.x + HALF + mom.x + HALF) / 2).toBe(f.x + HALF);

  // …and the cousin couple sits on its own row, left of focal's
  // parents, instead of being flung across the canvas.
  expect(positions.get("CousS")!.y).toBe(cous.y);
  expect(cous.y).toBe(dad.y);
  expect(cous.x).toBeLessThan(dad.x);
});

test("V5.1 M2: a married focal-row sibling stays flush and keeps focal on 0", () => {
  // The left walk. With 3 siblings, ⌊3/2⌋ = 1 goes LEFT of the focal
  // group, and S1 is a 2-slot unit — so the walk has to decrement by
  // THIS unit's width BEFORE placing, not after. Legacy inserted S1's
  // spouse into the row instead, shoving focal and both right-hand
  // siblings a full slot rightward off x=0.
  const fx = focalSiblingWithSpouse();
  const { positions } = placementProd(fx);

  expect(positions.get("F")!.x, "focal stays anchored at x=0").toBe(0);
  // [S1, S1sp] occupies the two slots immediately left of focal.
  expect(positions.get("S1sp")!.x).toBe(-SLOT.SLOT_W);
  expect(positions.get("S1")!.x).toBe(-2 * SLOT.SLOT_W);
  expect(positions.get("S2")!.x).toBe(SLOT.SLOT_W);
  expect(positions.get("S3")!.x).toBe(2 * SLOT.SLOT_W);
  for (const id of ["S1", "S1sp", "S2", "S3"]) {
    expect(positions.get(id)!.y, `${id} on the focal row`).toBe(
      positions.get("F")!.y
    );
  }

  // The parent couple is still exactly centered over the whole group.
  const p1 = positions.get("P1")!;
  const p2 = positions.get("P2")!;
  const kids = ["F", "S1", "S2", "S3"].map((id) => positions.get(id)!.x + HALF);
  expect((p1.x + HALF + p2.x + HALF) / 2).toBe(
    (Math.min(...kids) + Math.max(...kids)) / 2
  );
});

test("V5.1: an ancestor's second marriage keeps both couples adjacent", () => {
  // buildRow's single-core branch used to append every spouse to the
  // right of the core, so a childless spouse sorting before the real
  // co-parent got wedged between them — the couple 520 px apart, and
  // the half-sibling's trunk drawn from a card two slots away. Not an
  // adversarial shape: this is an ordinary second marriage, and the
  // registry had no ancestor-with-two-spouses fixture to catch it.
  const fx = ancestorSecondMarriage();
  const { positions } = placementProd(fx);

  const m = positions.get("M")!;
  const zco = positions.get("Zco")!;
  const aspouse = positions.get("Aspouse")!;
  expect(zco.y, "co-parent shares M's row").toBe(m.y);
  expect(aspouse.y, "other spouse shares M's row").toBe(m.y);
  expect(
    Math.abs(zco.x - m.x),
    `M+Zco co-parent Half, so they must be exactly adjacent (M@${m.x} Zco@${zco.x} Aspouse@${aspouse.x})`
  ).toBe(TIGHT_DIST);
  // The childless spouse takes the other side rather than the middle.
  expect(Math.abs(aspouse.x - m.x)).toBe(TIGHT_DIST);
  expect(Math.sign(zco.x - m.x)).not.toBe(Math.sign(aspouse.x - m.x));

  // NOT asserted: that Half sits exactly on the M+Zco trunk. M has two
  // families here — F by M alone and Half by M+Zco — so the two trunks
  // are 130 px apart and the ancestor row solver has a single degree of
  // freedom per unit, exactly like the multi-partner descendant case.
  // Centering both is geometrically impossible; giving ancestor rows
  // M1's per-family weighted mean is the M6 follow-up. What this test
  // pins is that the COUPLE is intact, which is what makes that
  // follow-up possible at all.
});

test("V5.1: a self-partner edge never eats a slot", () => {
  // Corrupt data: X recorded as their own partner. buildRow's couple
  // filter used to match X against itself, makeUnit emitted X in two
  // slots, and writeRow's second write overwrote the first — leaving a
  // permanent empty slot and pushing the real spouse an extra slot out.
  const ix = selfPartnerEdge().indexes;
  const allowed = new Set(ix.personById.keys());
  const gen = assignGenerations(ix, allowed, "K");
  const { roles } = classifyLineage(ix, "K", allowed);
  const positions = placeV5(ix, allowed, gen, roles, "K");

  const a = positions.get("A")!;
  const c = positions.get("C")!;
  expect(c.y).toBe(a.y);
  expect(
    Math.abs(c.x - a.x),
    `A's real spouse C must sit adjacent, not a slot away past a phantom (A@${a.x} C@${c.x})`
  ).toBe(TIGHT_DIST);

  // No empty slot anywhere in that row: every id is distinct and the
  // occupied xs are contiguous on the 260 stride.
  const xs = [...positions.values()]
    .filter((p) => p.y === a.y)
    .map((p) => p.x)
    .sort((m, n) => m - n);
  for (let i = 1; i < xs.length; i++) {
    expect(xs[i] - xs[i - 1], `gap in row y=${a.y}: ${xs.join(",")}`).toBe(
      SLOT.SLOT_W
    );
  }
});

test("V5.1: Step 6 never relocates a card Steps 1-5 already committed", () => {
  // A cousin subtree that walks into someone the focal's own descendant
  // pass already placed. `placeCousinSubtreesV5` filters only its
  // TOP-LEVEL children by "already placed", and hands each subtree a
  // fresh `visited`, so without the isPlaced guard the recursion places
  // that person a second time and overwrites them.
  //
  // The damage is invisible to every other check: it creates no overlap
  // (the collision multiset stays exact) and no diag entry (the shift
  // counters only wrap Step 7). It also SPLITS A COUPLE — `formUnit`
  // correctly refuses to re-absorb the already-placed spouse, so the
  // blood card walks off alone and its partner stays behind.
  const ix = cousinSubtreeReentry().indexes;
  const allowed = new Set(ix.personById.keys());
  const gen = assignGenerations(ix, allowed, "F");
  const { roles } = classifyLineage(ix, "F", allowed);
  const positions = placeV5(ix, allowed, gen, roles, "F");

  const z = positions.get("Z")!;
  const zs = positions.get("ZS")!;
  expect(zs.y, "Z and its spouse stay on one row").toBe(z.y);
  expect(
    Math.abs(zs.x - z.x),
    `Z+ZS co-parent ZK0/ZK1 and must stay adjacent (Z@${z.x} ZS@${zs.x})`
  ).toBe(TIGHT_DIST);
  // Z sits on its parents' trunk, where Step 1 put it.
  const d = positions.get("D")!;
  const ds = positions.get("Ds")!;
  expect((d.x + HALF + ds.x + HALF) / 2).toBe(z.x + HALF);
});

test("V5.1: the half-slot residual mirrors instead of always leaning right", () => {
  // The cousin translation is a SIGNED delta, so snapping it with plain
  // Math.round (ties toward +∞) sends a mirrored pair of subtrees the
  // same way: the left block leans inward while its right-hand twin
  // leans outward, a 130 px difference between two gaps the data says
  // are identical. Unforced left/right asymmetry is a real defect in a
  // pedigree, so the residual has to mirror with the tree.
  const ix = mirroredCousinStrips().indexes;
  const allowed = new Set(ix.personById.keys());
  const gen = assignGenerations(ix, allowed, "F");
  const { roles } = classifyLineage(ix, "F", allowed);
  const diag = makeV5PlacementDiag();
  const positions = placeV5(ix, allowed, gen, roles, "F", diag);

  // Neither block may be collision-dodged, or the comparison is moot.
  for (const [root, dx] of diag.cousinDodgePx) {
    expect(dx, `${root} must be free to center`).toBe(0);
  }

  const residual = (uncle: string, kids: string[]): number => {
    const anchor = positions.get(uncle)!.x + HALF;
    const cs = kids.map((k) => positions.get(k)!.x + HALF);
    return (Math.min(...cs) + Math.max(...cs)) / 2 - anchor;
  };
  const left = residual("UL", ["LC1", "LC2"]);
  const right = residual("UR", ["RC1", "RC2"]);
  expect(
    left,
    `mirrored subtrees must take mirrored residuals, got left=${left} right=${right}`
  ).toBe(-right);
});
