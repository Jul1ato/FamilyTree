// Typo tolerance: how far apart two spellings are.
//
// Damerau-Levenshtein rather than plain Levenshtein, because the typo a
// person actually makes while looking at a screen is a transposition —
// "Jasnen" for "Jansen", "Grooot" fixed by one delete but "Gorot" only
// by a swap. Plain Levenshtein charges two edits for a swap, which is
// exactly the budget that pushes a real typo out of range.
//
// The distance is bounded and the bound is the point. An unbounded
// distance over 13,000 people on every keystroke is a lot of arithmetic
// spent proving that "Jansen" is nowhere near "Vermeulen"; a bound lets
// the row loop bail the moment nothing in it can still come in under
// budget, which is the common case by a wide margin.

/**
 * How many edits we forgive at a given token length.
 *
 * Length-scaled, because one edit means something different at three
 * letters than at ten. "Jan" and "Jas" are one edit apart and are two
 * unrelated names; "Wijngaarden" and "Wijngarden" are one edit apart and
 * are the same farm. Below four characters we forgive nothing and lean
 * on prefix matching instead — which is what a user typing three letters
 * usually means anyway.
 */
export function maxEditsFor(length: number): number {
  if (length <= 3) return 0;
  if (length <= 6) return 1;
  return 2;
}

/**
 * Damerau-Levenshtein distance, capped at `max`.
 *
 * Returns the true distance when it is ≤ max, and `max + 1` as a
 * "further than you care about" sentinel otherwise. Callers only ever
 * compare against max, so the sentinel never has to be exact.
 */
export function boundedDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (max <= 0) return 1;

  const la = a.length;
  const lb = b.length;
  // A length gap bigger than the budget cannot be closed: every extra
  // character costs at least one insert.
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0) return lb <= max ? lb : max + 1;
  if (lb === 0) return la <= max ? la : max + 1;

  // Three rows, reused: the row before last is what makes the
  // transposition case reachable.
  let prev2 = new Array<number>(lb + 1);
  let prev1 = new Array<number>(lb + 1);
  let cur = new Array<number>(lb + 1);

  for (let j = 0; j <= lb; j++) prev1[j] = j;

  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    // Only the diagonal band of width `max` can hold a value under the
    // cap; outside it the distance is already too large by construction,
    // so we skip those cells instead of computing them.
    const from = Math.max(1, i - max);
    const to = Math.min(lb, i + max);
    if (from > 1) cur[from - 1] = max + 1;

    let rowBest = max + 1;
    for (let j = from; j <= to; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(
        prev1[j] + 1,        // delete from a
        cur[j - 1] + 1,      // insert into a
        prev1[j - 1] + cost  // substitute
      );
      // The Damerau part: two adjacent characters swapped.
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowBest) rowBest = v;
    }
    if (to < lb) cur[to + 1] = max + 1;

    // Nothing in this row is under budget, and rows only ever grow.
    if (rowBest > max) return max + 1;

    const spare = prev2;
    prev2 = prev1;
    prev1 = cur;
    cur = spare;
  }

  const d = prev1[lb];
  return d > max ? max + 1 : d;
}

/**
 * Convenience wrapper: "are these two the same word, allowing for the
 * usual number of slips at this length?"
 *
 * The budget comes from the shorter of the two, so that a long name
 * cannot buy extra forgiveness against a short one.
 */
export function withinTypoRange(a: string, b: string): number | null {
  const max = maxEditsFor(Math.min(a.length, b.length));
  if (max === 0) return a === b ? 0 : null;
  const d = boundedDistance(a, b, max);
  return d <= max ? d : null;
}
