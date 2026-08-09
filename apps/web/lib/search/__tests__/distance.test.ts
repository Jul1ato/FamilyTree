import { describe, expect, it } from "vitest";
import { boundedDistance, maxEditsFor, withinTypoRange } from "../distance";

describe("boundedDistance", () => {
  it("is zero for identical strings", () => {
    expect(boundedDistance("jansen", "jansen", 2)).toBe(0);
  });

  it("counts a single insertion", () => {
    expect(boundedDistance("jansen", "janssen", 2)).toBe(1);
  });

  it("counts a single deletion", () => {
    expect(boundedDistance("wijngaarden", "wijngarden", 2)).toBe(1);
  });

  it("counts a single substitution", () => {
    expect(boundedDistance("bakker", "bekker", 2)).toBe(1);
  });

  it("charges one edit for a transposition, not two", () => {
    // The whole reason for Damerau: this is what a real typo looks like.
    expect(boundedDistance("jansen", "jasnen", 2)).toBe(1);
    expect(boundedDistance("groot", "groot", 2)).toBe(0);
    expect(boundedDistance("hendrik", "hedrnik", 2)).toBe(2);
  });

  it("returns max+1 rather than the true distance once over budget", () => {
    // The caller only ever asks "is it within budget", so the exact
    // value past the cap is deliberately not computed.
    expect(boundedDistance("jansen", "vermeulen", 2)).toBe(3);
  });

  it("rejects on length gap without doing the work", () => {
    expect(boundedDistance("jan", "janszoonvanleeuwen", 2)).toBe(3);
  });

  it("handles an empty side", () => {
    expect(boundedDistance("", "jan", 2)).toBe(3);
    expect(boundedDistance("", "ja", 2)).toBe(2);
    expect(boundedDistance("jan", "", 3)).toBe(3);
  });

  it("agrees with a naive reference implementation inside the band", () => {
    const naive = (a: string, b: string): number => {
      const d: number[][] = [];
      for (let i = 0; i <= a.length; i++) d[i] = [i];
      for (let j = 0; j <= b.length; j++) d[0][j] = j;
      for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
          const cost = a[i - 1] === b[j - 1] ? 0 : 1;
          d[i][j] = Math.min(
            d[i - 1][j] + 1,
            d[i][j - 1] + 1,
            d[i - 1][j - 1] + cost
          );
          if (
            i > 1 &&
            j > 1 &&
            a[i - 1] === b[j - 2] &&
            a[i - 2] === b[j - 1]
          ) {
            d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
          }
        }
      }
      return d[a.length][b.length];
    };

    const words = [
      "jansen", "janssen", "janszen", "jasnen", "groot", "grote", "grooot",
      "de", "der", "wijngaarden", "wijngarden", "meijer", "meyer", "bakker",
      "bekker", "hendrik", "hendrika", "", "a", "ab", "ba",
    ];
    for (const a of words) {
      for (const b of words) {
        const truth = naive(a, b);
        const got = boundedDistance(a, b, 2);
        if (truth <= 2) {
          expect([a, b, got]).toEqual([a, b, truth]);
        } else {
          expect([a, b, got > 2]).toEqual([a, b, true]);
        }
      }
    }
  });
});

describe("maxEditsFor", () => {
  it("forgives nothing at three characters or fewer", () => {
    // "Jan" and "Jas" are one edit apart and two different people.
    expect(maxEditsFor(3)).toBe(0);
  });

  it("forgives one edit in the middle range and two beyond it", () => {
    expect(maxEditsFor(4)).toBe(1);
    expect(maxEditsFor(6)).toBe(1);
    expect(maxEditsFor(7)).toBe(2);
  });
});

describe("withinTypoRange", () => {
  it("budgets from the shorter word", () => {
    // "jan" gets no budget even against a long name.
    expect(withinTypoRange("jan", "janssens")).toBeNull();
  });

  it("accepts the everyday misspellings", () => {
    expect(withinTypoRange("janssen", "jansen")).toBe(1);
    expect(withinTypoRange("wijngarden", "wijngaarden")).toBe(1);
  });

  it("refuses two different short names", () => {
    expect(withinTypoRange("jan", "jas")).toBeNull();
    expect(withinTypoRange("piet", "riet")).toBe(1);
  });
});
