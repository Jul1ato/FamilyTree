import { describe, test, expect } from "vitest";
import { solveMinDisplacement, type PavItem } from "../pav";

// Deterministic PRNG (same Mulberry32 pattern as hash.test.ts). Never use
// Math.random in tests — reruns must be reproducible.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function objectiveOf(items: PavItem[], positions: number[]): number {
  let obj = 0;
  for (let i = 0; i < items.length; i++) {
    obj += items[i].weight * (positions[i] - items[i].desired) ** 2;
  }
  return obj;
}

function expectFeasible(items: PavItem[], positions: number[]): void {
  for (let i = 1; i < items.length; i++) {
    expect(positions[i] - positions[i - 1]).toBeGreaterThanOrEqual(
      items[i].minGapBefore - 1e-9
    );
  }
}

// Exact reference solver for small n via block-structure enumeration.
// Bit k of `mask` (k = 0..n-2) marks the gap constraint between items k and
// k+1 as TIGHT; maximal runs of tight constraints form blocks. In the
// transformed space (y_i = p_i − P_i, d_i = desired_i − P_i) each block's
// common y value must be the weighted mean of its d's (unconstrained local
// minimum), and the candidate is feasible only if block values are
// non-decreasing across block boundaries. The true optimum's block structure
// is among the 2^(n−1) candidates, and every feasible candidate's objective
// is ≥ the optimum's, so the minimum-objective feasible candidate IS the
// optimum (unique, since the objective is strictly convex).
function bruteForceSolve(items: PavItem[]): {
  positions: number[];
  objective: number;
} {
  const n = items.length;
  const P: number[] = [];
  const d: number[] = [];
  const w: number[] = [];
  let prefix = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) prefix += items[i].minGapBefore;
    P.push(prefix);
    d.push(items[i].desired - prefix);
    w.push(items[i].weight);
  }
  let best: { positions: number[]; objective: number } | null = null;
  for (let mask = 0; mask < 1 << (n - 1); mask++) {
    const y = new Array<number>(n);
    let feasible = true;
    let prevBlockValue = -Infinity;
    let start = 0;
    for (let i = 0; i < n; i++) {
      const blockEndsHere = i === n - 1 || (mask & (1 << i)) === 0;
      if (!blockEndsHere) continue;
      let sumW = 0;
      let sumWD = 0;
      for (let j = start; j <= i; j++) {
        sumW += w[j];
        sumWD += w[j] * d[j];
      }
      const value = sumWD / sumW;
      // Feasibility: y-block values must be non-decreasing across
      // block boundaries (tiny tolerance for float noise).
      if (value < prevBlockValue - 1e-12) {
        feasible = false;
        break;
      }
      for (let j = start; j <= i; j++) y[j] = value;
      prevBlockValue = value;
      start = i + 1;
    }
    if (!feasible) continue;
    const positions = y.map((v, i) => v + P[i]);
    const objective = objectiveOf(items, positions);
    if (best === null || objective < best.objective) {
      best = { positions, objective };
    }
  }
  if (best === null) throw new Error("bruteForceSolve: no feasible candidate");
  return best;
}

describe("solveMinDisplacement", () => {
  test("no conflicts → returns desireds exactly (identity)", () => {
    // Gaps already satisfied: 5 − 0 = 5 ≥ 2 and 12 − 5 = 7 ≥ 3.
    // Values chosen to round-trip the transform exactly in floating point.
    const items: PavItem[] = [
      { desired: 0, weight: 1, minGapBefore: 0 },
      { desired: 5, weight: 2, minGapBefore: 2 },
      { desired: 12, weight: 5, minGapBefore: 3 },
    ];
    expect(solveMinDisplacement(items)).toEqual([0, 5, 12]);
  });

  test("two equal-weight items, both desired 0, gap 1 → split the difference", () => {
    const items: PavItem[] = [
      { desired: 0, weight: 1, minGapBefore: 0 },
      { desired: 0, weight: 1, minGapBefore: 1 },
    ];
    const p = solveMinDisplacement(items);
    expect(p[0]).toBeCloseTo(-0.5, 12);
    expect(p[1]).toBeCloseTo(0.5, 12);
  });

  test("weights 3:1, both desired 0, gap 1 → heavy item moves 1/4, light 3/4", () => {
    // Transformed: d = [0, −1], merged mean = (0·3 + (−1)·1)/4 = −0.25.
    // p = [−0.25, −0.25 + 1] = [−0.25, 0.75].
    const items: PavItem[] = [
      { desired: 0, weight: 3, minGapBefore: 0 },
      { desired: 0, weight: 1, minGapBefore: 1 },
    ];
    const p = solveMinDisplacement(items);
    expect(p[0]).toBeCloseTo(-0.25, 12);
    expect(p[1]).toBeCloseTo(0.75, 12);
  });

  test("three-way cascade merge (hand-computed weighted means)", () => {
    // Gaps of 1 each → P = [0, 1, 2]; transformed d = [0, 1, −2], w = [1, 1, 2].
    // PAV trace:
    //   push d0 = 0 (w 1)             → blocks: [0]
    //   push d1 = 1 (w 1), 1 ≥ 0      → blocks: [0], [1]
    //   push d2 = −2 (w 2), −2 < 1    → merge: (1·1 + (−2)·2)/3 = −1 (w 3)
    //   cascade: −1 < 0               → merge: (0·1 + (−1)·3)/4 = −0.75 (w 4)
    // Single block y = −0.75 → p = [−0.75, 0.25, 1.25].
    const items: PavItem[] = [
      { desired: 0, weight: 1, minGapBefore: 0 },
      { desired: 2, weight: 1, minGapBefore: 1 },
      { desired: 0, weight: 2, minGapBefore: 1 },
    ];
    const p = solveMinDisplacement(items);
    expect(p[0]).toBeCloseTo(-0.75, 12);
    expect(p[1]).toBeCloseTo(0.25, 12);
    expect(p[2]).toBeCloseTo(1.25, 12);
  });

  test("heterogeneous gaps: transform handles unequal minGapBefore", () => {
    // Gaps [_, 2, 3] → P = [0, 2, 5]; all desired 0 → d = [0, −2, −5],
    // w = [2, 1, 1]. Everything merges:
    //   (0·2 + (−2)·1)/3 = −2/3, then ((−2/3)·3 + (−5)·1)/4 = −7/4.
    // y = −1.75 → p = [−1.75, −1.75 + 2, −1.75 + 5] = [−1.75, 0.25, 3.25].
    const items: PavItem[] = [
      { desired: 0, weight: 2, minGapBefore: 0 },
      { desired: 0, weight: 1, minGapBefore: 2 },
      { desired: 0, weight: 1, minGapBefore: 3 },
    ];
    const p = solveMinDisplacement(items);
    expect(p[0]).toBeCloseTo(-1.75, 12);
    expect(p[1]).toBeCloseTo(0.25, 12);
    expect(p[2]).toBeCloseTo(3.25, 12);
    expectFeasible(items, p);
  });

  test("matches brute-force exact solver on 200 seeded random 5-item instances", () => {
    const rng = mulberry32(0x5eed_a11);
    for (let trial = 0; trial < 200; trial++) {
      const items: PavItem[] = [];
      for (let i = 0; i < 5; i++) {
        items.push({
          desired: rng() * 20 - 10,
          weight: 0.5 + rng() * 4,
          minGapBefore: i === 0 ? 0 : rng() * 3,
        });
      }
      const pav = solveMinDisplacement(items);
      const ref = bruteForceSolve(items);
      expectFeasible(items, pav);
      expect(Math.abs(objectiveOf(items, pav) - ref.objective)).toBeLessThan(
        1e-6
      );
      for (let i = 0; i < 5; i++) {
        expect(Math.abs(pav[i] - ref.positions[i])).toBeLessThan(1e-6);
      }
    }
  });

  test("monotone operator: raising one desired never lowers any output (seeded fuzz)", () => {
    const rng = mulberry32(0xcafe_f00d);
    for (let trial = 0; trial < 50; trial++) {
      const n = 6;
      const items: PavItem[] = [];
      for (let i = 0; i < n; i++) {
        items.push({
          desired: rng() * 20 - 10,
          weight: 0.5 + rng() * 4,
          minGapBefore: i === 0 ? 0 : rng() * 3,
        });
      }
      const base = solveMinDisplacement(items);
      const j = Math.floor(rng() * n);
      const bumped = items.map((item, i) =>
        i === j ? { ...item, desired: item.desired + 0.1 + rng() * 5 } : item
      );
      const perturbed = solveMinDisplacement(bumped);
      for (let i = 0; i < n; i++) {
        expect(perturbed[i]).toBeGreaterThanOrEqual(base[i] - 1e-9);
      }
    }
  });

  test("O(n) perf smoke: 100k items in < 200ms", () => {
    const rng = mulberry32(0xbeef_cafe);
    const n = 100_000;
    const items: PavItem[] = [];
    for (let i = 0; i < n; i++) {
      items.push({
        desired: rng() * 1000,
        weight: 0.5 + rng() * 4,
        minGapBefore: i === 0 ? 0 : rng() * 2,
      });
    }
    // Warm-up so the JIT compiles the solver before we time it.
    solveMinDisplacement(items.slice(0, 1000));
    const start = performance.now();
    const p = solveMinDisplacement(items);
    const elapsed = performance.now() - start;
    expect(p).toHaveLength(n);
    expect(elapsed).toBeLessThan(200);
    expectFeasible(items, p);
  });

  test("weight dominance: weight-1000 item barely moves against weight-1 conflict", () => {
    // Transformed d = [0, −5]; merged mean = −5/1001 ≈ −0.005.
    const items: PavItem[] = [
      { desired: 0, weight: 1000, minGapBefore: 0 },
      { desired: -4, weight: 1, minGapBefore: 1 },
    ];
    const p = solveMinDisplacement(items);
    expect(Math.abs(p[0] - 0)).toBeLessThan(0.01); // heavy stays put
    expect(p[1] - p[0]).toBeCloseTo(1, 9); // light absorbs the gap
  });

  test("edge cases: empty and single item", () => {
    expect(solveMinDisplacement([])).toEqual([]);
    // Single item: minGapBefore is ignored for i = 0.
    expect(
      solveMinDisplacement([{ desired: 7.5, weight: 2, minGapBefore: 99 }])
    ).toEqual([7.5]);
  });

  test("non-finite inputs throw (layout lint forbids NaN)", () => {
    expect(() =>
      solveMinDisplacement([{ desired: NaN, weight: 1, minGapBefore: 0 }])
    ).toThrow(/non-finite/);
    expect(() =>
      solveMinDisplacement([{ desired: 0, weight: Infinity, minGapBefore: 0 }])
    ).toThrow(/non-finite/);
    expect(() =>
      solveMinDisplacement([
        { desired: 0, weight: 1, minGapBefore: 0 },
        { desired: 1, weight: 1, minGapBefore: -Infinity },
      ])
    ).toThrow(/non-finite/);
  });

  test("zero weight is clamped defensively: weightless item gives way entirely", () => {
    const items: PavItem[] = [
      { desired: 0, weight: 0, minGapBefore: 0 },
      { desired: -5, weight: 1, minGapBefore: 1 },
    ];
    const p = solveMinDisplacement(items);
    expect(p.every((v) => Number.isFinite(v))).toBe(true);
    expect(p[1]).toBeCloseTo(-5, 6); // weighted item ~keeps its desired
    expectFeasible(items, p);
  });
});
