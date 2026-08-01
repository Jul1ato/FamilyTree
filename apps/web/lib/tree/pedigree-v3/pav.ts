// Exact O(n) min-displacement 1D solver (isotonic regression / PAV).
//
// Given an ordered row of items, each with a desired position, a weight,
// and a hard minimum gap to its predecessor, find positions p[] minimizing
//
//     Σ weight_i · (p_i − desired_i)²
//
// subject to  p_i − p_{i−1} ≥ minGapBefore_i  for i ≥ 1.
//
// This is the workhorse for placement: "put everyone where they want to be,
// but never let cards overlap, and spread any unavoidable displacement
// across neighbors in proportion to their weights."
//
// ── The transform ────────────────────────────────────────────────────────
// Let P[0] = 0 and P[i] = P[i−1] + minGapBefore_i (prefix-summed gaps).
// Substitute y_i = p_i − P[i] and d_i = desired_i − P[i]. Then
//
//     p_i − p_{i−1} ≥ minGapBefore_i   ⟺   y_i ≥ y_{i−1}
//
// and the objective becomes Σ w_i (y_i − d_i)²: plain weighted isotonic
// regression of d onto non-decreasing sequences. Solve for y, map back
// p_i = y_i + P[i].
//
// ── Pool-Adjacent-Violators (PAV) ────────────────────────────────────────
// Scan left to right keeping a stack of "blocks". Each block carries the
// weighted mean of the d's it covers. Push each item as its own block;
// while the top block's mean is below its predecessor's, merge them
// (combined weighted mean, summed weight). Every item then takes its
// block's mean as y_i.
//
// KKT intuition for why this is the exact optimum: within a block all gap
// constraints are tight (items are pinned shoulder-to-shoulder), so the
// only free variable is the block's common y value, and the quadratic is
// minimized at the block's weighted mean. Between blocks the constraint is
// slack and means are strictly increasing, so each block's mean is locally
// unconstrained — no perturbation can improve the objective. Each item is
// pushed once and each merge consumes a block, so the whole scan is O(n).

export interface PavItem {
  desired: number; // desired position (e.g. px center)
  weight: number; // > 0; relative importance
  minGapBefore: number; // hard minimum: p[i] - p[i-1] >= minGapBefore (ignored for i=0)
}

// Weights must be positive for the weighted means to be defined; clamp
// defensively rather than throwing so a degenerate caller degrades to
// "this item barely matters" instead of crashing the layout. The upper
// clamp keeps the merge arithmetic (sums of weight products) far away
// from Float64 overflow — two ~1e308 weights would sum to Infinity and
// poison every mean to NaN, defeating the non-finite input guard below.
// Real callers use weights between 1e-3 and a few hundred.
const MIN_WEIGHT = 1e-9;
const MAX_WEIGHT = 1e12;

// Minimizes Σ weight_i * (p_i - desired_i)^2 subject to the ordered
// min-gap constraints. Order of items is fixed. Returns optimal p[].
export function solveMinDisplacement(items: PavItem[]): number[] {
  const n = items.length;
  if (n === 0) return [];

  // Transform to standard isotonic form (see header). Non-finite inputs
  // are rejected loudly — the layout lint forbids NaN, and a NaN here
  // would silently poison every position to its right.
  const prefixGap = new Float64Array(n); // P[i]
  const d = new Float64Array(n); // transformed desireds
  const w = new Float64Array(n); // clamped weights
  let prefix = 0;
  for (let i = 0; i < n; i++) {
    const item = items[i];
    if (
      !Number.isFinite(item.desired) ||
      !Number.isFinite(item.weight) ||
      !Number.isFinite(item.minGapBefore)
    ) {
      throw new Error(
        `solveMinDisplacement: non-finite input at index ${i} ` +
          `(desired=${item.desired}, weight=${item.weight}, minGapBefore=${item.minGapBefore})`
      );
    }
    if (i > 0) prefix += item.minGapBefore; // minGapBefore is ignored for i=0
    prefixGap[i] = prefix;
    d[i] = item.desired - prefix;
    w[i] =
      item.weight > 0 ? Math.min(item.weight, MAX_WEIGHT) : MIN_WEIGHT;
  }

  // PAV block stack as parallel arrays (no per-block allocations).
  // blockMean/blockWeight hold the running weighted mean and total weight;
  // blockEnd holds the index of the block's last item.
  const blockMean = new Float64Array(n);
  const blockWeight = new Float64Array(n);
  const blockEnd = new Int32Array(n);
  let top = -1;

  for (let i = 0; i < n; i++) {
    // Push item i as a singleton block…
    top++;
    blockMean[top] = d[i];
    blockWeight[top] = w[i];
    blockEnd[top] = i;
    // …then merge downward while the monotonicity of block means is
    // violated. Merging replaces two blocks by one at their combined
    // weighted mean, which can in turn violate against the next block
    // down — hence the cascade.
    while (top > 0 && blockMean[top] < blockMean[top - 1]) {
      const mergedWeight = blockWeight[top - 1] + blockWeight[top];
      blockMean[top - 1] =
        (blockMean[top - 1] * blockWeight[top - 1] +
          blockMean[top] * blockWeight[top]) /
        mergedWeight;
      blockWeight[top - 1] = mergedWeight;
      blockEnd[top - 1] = blockEnd[top];
      top--;
    }
  }

  // Expand blocks back to per-item y values and undo the transform:
  // p_i = y_i + P[i].
  const positions = new Array<number>(n);
  let i = 0;
  for (let b = 0; b <= top; b++) {
    const end = blockEnd[b];
    for (; i <= end; i++) {
      positions[i] = blockMean[b] + prefixGap[i];
    }
  }

  // Feasibility repair: the transform is exact in real arithmetic, but
  // when |desired| dwarfs the gaps (≳1e15, beyond any layout scale) the
  // d = desired − prefix subtraction can round the gap away entirely and
  // the back-transform returns positions that violate the hard min-gap
  // constraints. One monotone left-to-right pass restores feasibility
  // unconditionally; at sane scales the worst observed drift is ~1e-11
  // px, so this is a no-op for every real caller.
  for (let k = 1; k < n; k++) {
    const minPos = positions[k - 1] + items[k].minGapBefore;
    if (positions[k] < minPos) positions[k] = minPos;
  }
  return positions;
}
