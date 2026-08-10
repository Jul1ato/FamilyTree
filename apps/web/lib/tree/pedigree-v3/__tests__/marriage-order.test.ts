import { describe, test, expect } from "vitest";
import { marriageSortKey, compareSpousesChronological } from "../marriage-order";
import type { TreeIndexes } from "../../indexes";
import type { TreePerson } from "../../types";
import { twoMarriagesWithDates, twoMarriagesChildBirthFallback } from "./fixtures";

function stubPerson(id: string, overrides: Partial<TreePerson> = {}): TreePerson {
  return {
    id,
    name: id,
    gender: "X",
    nickname: "",
    firstName: id,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

// Minimal hand-built TreeIndexes for cases the fixture registry doesn't
// need a full placement shape for — marriageSortKey only reads
// partnerMarriage / childrenOf / personById.
function stubIndexes(opts: {
  partnerMarriage?: TreeIndexes["partnerMarriage"];
  childrenOf?: TreeIndexes["childrenOf"];
  persons?: TreePerson[];
}): TreeIndexes {
  const personById = new Map<string, TreePerson>();
  for (const p of opts.persons ?? []) personById.set(p.id, p);
  return {
    personById,
    childrenOf: opts.childrenOf ?? new Map(),
    parentsOf: new Map(),
    partnersOf: new Map(),
    partnerMarriage: opts.partnerMarriage ?? new Map(),
  };
}

describe("marriageSortKey", () => {
  test("uses the marriage date when present", () => {
    const ix = stubIndexes({
      partnerMarriage: new Map([["blood|spouse", { date: "1973-10-23", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }]]),
    });
    expect(marriageSortKey("blood", "spouse", ix)).toBe("1973-10-23");
  });

  test("normalizes a DD-MM-YYYY marriage date to YYYY-MM-DD for correct sorting", () => {
    const ix = stubIndexes({
      partnerMarriage: new Map([["blood|spouse", { date: "23-10-1973", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }]]),
    });
    expect(marriageSortKey("blood", "spouse", ix)).toBe("1973-10-23");
  });

  test("falls back to the eldest shared child's birth when there is no marriage date", () => {
    const ix = stubIndexes({
      childrenOf: new Map([
        ["blood", ["K1", "K2"]],
        ["spouse", ["K1", "K2"]],
      ]),
      persons: [stubPerson("K1", { birth: "1980" }), stubPerson("K2", { birth: "1976" })],
    });
    // K2 (1976) is the eldest of the two shared children.
    expect(marriageSortKey("blood", "spouse", ix)).toBe("1976");
  });

  test("only counts children shared by BOTH this blood id and this spouse", () => {
    const ix = stubIndexes({
      childrenOf: new Map([
        ["blood", ["K1"]], // K2 is blood's child by a DIFFERENT spouse
        ["spouse", ["K3"]],
        ["other", ["K2"]],
      ]),
      persons: [
        stubPerson("K1", { birth: "1990" }),
        stubPerson("K2", { birth: "1970" }), // earliest overall, but not shared
        stubPerson("K3", { birth: "1990" }),
      ],
    });
    // No child is shared by blood AND spouse → falls through to "".
    expect(marriageSortKey("blood", "spouse", ix)).toBe("");
  });

  test("falls back to the spouse's death date when there is no marriage date or shared child birth", () => {
    const ix = stubIndexes({
      persons: [stubPerson("spouse", { death: "1955" })],
    });
    expect(marriageSortKey("blood", "spouse", ix)).toBe("1955");
  });

  test("returns empty string when nothing is known", () => {
    const ix = stubIndexes({});
    expect(marriageSortKey("blood", "spouse", ix)).toBe("");
  });

  test("never uses isEnded/divorce status to rank a marriage", () => {
    // A widowed marriage (isEnded: false, spouse simply died) must sort
    // by its start date like any other — not be treated as "less first"
    // than a marriage that was formally ended.
    const ix = stubIndexes({
      partnerMarriage: new Map([["blood|spouse", { date: "1973-10-23", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }]]),
    });
    expect(marriageSortKey("blood", "spouse", ix)).toBe("1973-10-23");
  });
});

describe("compareSpousesChronological", () => {
  test("descending: later marriage sorts first", () => {
    const ix = stubIndexes({
      partnerMarriage: new Map([
        ["blood|early", { date: "1973-10-23", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }],
        ["blood|late", { date: "2004-06-12", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }],
      ]),
    });
    const arr = ["early", "late"];
    arr.sort((a, b) => compareSpousesChronological("blood", a, b, ix));
    expect(arr).toEqual(["late", "early"]);
  });

  test("unknown keys sort last even under descending order", () => {
    const ix = stubIndexes({
      partnerMarriage: new Map([
        ["blood|dated", { date: "1973-10-23", place: null, isEnded: false, endDate: null, endPlace: null, relationshipType: null, isLivesWithKind: false }],
      ]),
    });
    const arr = ["undated", "dated"];
    arr.sort((a, b) => compareSpousesChronological("blood", a, b, ix));
    expect(arr).toEqual(["dated", "undated"]);
  });

  test("undated pairs tiebreak ascending by id — matches the pre-Change-C default order", () => {
    const ix = stubIndexes({});
    const arr = ["Zed", "Amy"];
    arr.sort((a, b) => compareSpousesChronological("blood", a, b, ix));
    expect(arr).toEqual(["Amy", "Zed"]);
  });
});

describe("chronological ordering through full placement (integration)", () => {
  test("twoMarriagesWithDates: SA (1973) sorts before SB (2004) despite SA > SB by id", () => {
    const { indexes } = twoMarriagesWithDates();
    const arr = ["SB", "SA"]; // insertion order, deliberately reversed
    arr.sort((a, b) => compareSpousesChronological("D", a, b, indexes));
    expect(arr, "descending: SB (later) first, SA (earlier) last").toEqual(["SB", "SA"]);
  });

  test("twoMarriagesChildBirthFallback: same order via eldest-shared-child-birth, no dates involved", () => {
    const { indexes } = twoMarriagesChildBirthFallback();
    expect(indexes.partnerMarriage.size, "fixture is deliberately date-free").toBe(0);
    const arr = ["SB", "SA"];
    arr.sort((a, b) => compareSpousesChronological("D", a, b, indexes));
    expect(arr).toEqual(["SB", "SA"]);
  });
});
