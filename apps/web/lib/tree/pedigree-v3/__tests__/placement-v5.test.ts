import { test, expect } from "vitest";
import { assignGenerations } from "../layering";
import { classifyLineage } from "../lineage-roles";
import { placeV5 } from "../placement-v5";
import { SLOT } from "../types";
import type { LineageRole } from "../types";
import {
  nuclearFamily,
  threeGenPedigree,
  cousins,
  deepPedigree,
  cycle,
  childlessAncestorSibling,
  focalWithTwoSiblings,
  widePaternalSide,
  orphanStackBetweenFamilies,
} from "./fixtures";
import type { TreeIndexes } from "../../indexes";

const HALF = SLOT.SLOT_W / 2;
const TIGHT_DIST = SLOT.SLOT_W + SLOT.SIB_GAP;
// The half-slot snap can move a conflict-displaced unit by up to 65 px;
// anything within this is "centered" for certificate purposes.
const SNAP_TOL = SLOT.SLOT_W / 4 + 1; // 66

function placement(fx: { indexes: TreeIndexes; focal: string }) {
  const allowed = new Set(fx.indexes.personById.keys());
  const gen = assignGenerations(fx.indexes, allowed);
  const { roles } = classifyLineage(fx.indexes, fx.focal, allowed);
  const positions = placeV5(fx.indexes, allowed, gen, roles, fx.focal);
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
  for (const make of [nuclearFamily, cousins, deepPedigree, widePaternalSide]) {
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
  for (const make of [
    nuclearFamily,
    threeGenPedigree,
    cousins,
    deepPedigree,
    childlessAncestorSibling,
    focalWithTwoSiblings,
    widePaternalSide,
  ]) {
    const { positions } = placement(make());
    for (const [id, p] of positions) {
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
  for (const make of [
    nuclearFamily,
    threeGenPedigree,
    cousins,
    deepPedigree,
    childlessAncestorSibling,
    focalWithTwoSiblings,
    widePaternalSide,
  ]) {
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
          `couple ${a}+${b} must be exactly adjacent`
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
