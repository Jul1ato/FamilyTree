import { describe, expect, it } from "vitest";
import type { TreePerson } from "@/lib/tree/types";
import {
  CANDIDATE_MIN,
  SUGGEST_MIN,
  matchPerson,
  yearOf,
  type MatchTarget,
} from "../match";

// The matcher decides whether a name on a document is somebody the tree
// already has. Getting it wrong in one direction produces a duplicate
// ancestor; in the other, it welds two people into one. The second is
// much harder to notice and much harder to undo, which is why most of
// what is tested here is the refusals.

function person(over: Partial<TreePerson> = {}): TreePerson {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Willem de Groot",
    gender: "M",
    nickname: "",
    firstName: "Willem",
    middleName: "",
    surname: "de Groot",
    birth: "1897",
    birthRaw: null,
    birthPlace: "Aalten",
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: false,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function target(over: Partial<MatchTarget> = {}): MatchTarget {
  return {
    name: "Willem de Groot",
    firstName: "Willem",
    surname: "de Groot",
    gender: "M",
    birthDateRaw: "1897",
    birthPlace: "Aalten",
    deathDateRaw: "",
    deathPlace: "",
    ...over,
  };
}

describe("yearOf", () => {
  it("reads a year out of every date shape the app produces", () => {
    expect(yearOf("1897")).toBe(1897);
    expect(yearOf("1897-03-12")).toBe(1897);
    expect(yearOf("12-03-1897")).toBe(1897);
    expect(yearOf("ca. 1890")).toBe(1890);
    expect(yearOf("voor 1900")).toBe(1900);
  });

  it("refuses anything that could not be a year", () => {
    expect(yearOf("")).toBeNull();
    expect(yearOf(null)).toBeNull();
    expect(yearOf("oud 34 jaren")).toBeNull();
    expect(yearOf("12-03")).toBeNull();
  });
});

describe("matchPerson", () => {
  it("suggests a person whose name, year and place all agree", () => {
    const { candidates, suggestion } = matchPerson(target(), [person()]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].score).toBeGreaterThanOrEqual(SUGGEST_MIN);
    expect(suggestion).toEqual({
      kind: "match",
      personId: "11111111-1111-1111-1111-111111111111",
    });
  });

  it("ignores accents and case, the way the tree's own search does", () => {
    const { suggestion } = matchPerson(
      target({ name: "wíllem de gróót", firstName: "wíllem", surname: "de gróót" }),
      [person()]
    );
    expect(suggestion.kind).toBe("match");
  });

  it("rejects an identical name born eleven years apart", () => {
    // The failure this whole file exists for: Dutch given names repeat
    // down a family, so a perfect name match with an impossible year has
    // to lose to the year.
    const { candidates, suggestion } = matchPerson(
      target({ birthDateRaw: "1908" }),
      [person()]
    );
    expect(candidates).toHaveLength(0);
    expect(suggestion).toEqual({ kind: "unresolved" });
  });

  it("tolerates a two-year drift, which the records themselves have", () => {
    const { suggestion } = matchPerson(target({ birthDateRaw: "1899" }), [person()]);
    expect(suggestion.kind).toBe("match");
  });

  it("rejects on a death-year conflict as well as a birth-year one", () => {
    const { candidates } = matchPerson(
      target({ birthDateRaw: "", deathDateRaw: "1975" }),
      [person({ death: "1950" })]
    );
    expect(candidates).toHaveLength(0);
  });

  it("rejects a man matched to a woman when both are recorded", () => {
    const { candidates } = matchPerson(target({ gender: "V" }), [person()]);
    expect(candidates).toHaveLength(0);
  });

  it("does not treat an unrecorded gender as a conflict", () => {
    const { suggestion } = matchPerson(target({ gender: "X" }), [person()]);
    expect(suggestion.kind).toBe("match");
  });

  it("leaves two equally good candidates for a human to choose between", () => {
    const twin = person({ id: "22222222-2222-2222-2222-222222222222" });
    const { candidates, suggestion } = matchPerson(target(), [person(), twin]);
    expect(candidates).toHaveLength(2);
    // Both are above the threshold; neither is the answer.
    expect(candidates[0].score).toBeGreaterThanOrEqual(SUGGEST_MIN);
    expect(suggestion).toEqual({ kind: "unresolved" });
  });

  it("skips a person the document does not name", () => {
    const { candidates, suggestion } = matchPerson(
      target({ name: "", firstName: "", surname: "" }),
      [person()]
    );
    expect(candidates).toHaveLength(0);
    expect(suggestion).toEqual({ kind: "skip" });
  });

  it("does not offer someone another item on the same record already took", () => {
    const { candidates } = matchPerson(
      target(),
      [person()],
      new Set(["11111111-1111-1111-1111-111111111111"])
    );
    expect(candidates).toHaveLength(0);
  });

  it("drops a surname-only coincidence below the candidate floor", () => {
    const { candidates } = matchPerson(
      target({ name: "Anna de Groot", firstName: "Anna", gender: "V", birthDateRaw: "", birthPlace: "" }),
      [person({ gender: "X" })]
    );
    // +20 for the surname alone is under CANDIDATE_MIN — a shared
    // surname in a Dutch tree is not evidence of anything.
    expect(CANDIDATE_MIN).toBeGreaterThan(20);
    expect(candidates).toHaveLength(0);
  });

  it("gives a stable order when two candidates tie", () => {
    const a = person({ id: "aaaaaaaa-1111-1111-1111-111111111111" });
    const b = person({ id: "bbbbbbbb-1111-1111-1111-111111111111" });
    const first = matchPerson(target(), [b, a]).candidates.map((c) => c.personId);
    const second = matchPerson(target(), [a, b]).candidates.map((c) => c.personId);
    expect(first).toEqual(second);
  });
});
