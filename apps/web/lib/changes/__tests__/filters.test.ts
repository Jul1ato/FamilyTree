import { describe, test, expect } from "vitest";
import {
  entityKindsFor,
  filterKey,
  filterToSearchParams,
  isFilterActive,
  parseChangesSearchParams,
  rangeSince,
  validateResolvedFilter,
} from "../filters";

const PERSON = "22222222-2222-2222-2222-222222222222";
const ACTOR = "55555555-5555-5555-5555-555555555555";

describe("parseChangesSearchParams", () => {
  test("an empty request parses to a fully-empty filter", () => {
    expect(parseChangesSearchParams({})).toEqual({
      person: null,
      actor: null,
      category: null,
      range: null,
      q: null,
    });
  });

  test("well-formed params all parse", () => {
    expect(
      parseChangesSearchParams({
        person: PERSON,
        actor: ACTOR,
        category: "relations",
        range: "7d",
        q: "Jansen",
      })
    ).toEqual({ person: PERSON, actor: ACTOR, category: "relations", range: "7d", q: "Jansen" });
  });

  test("Next's string[] for a repeated key reads as its first value", () => {
    expect(parseChangesSearchParams({ q: ["first", "second"] })).toEqual(
      expect.objectContaining({ q: "first" })
    );
  });

  test("a malformed uuid, category or range falls back to absent rather than erroring", () => {
    expect(
      parseChangesSearchParams({ person: "not-a-uuid", category: "bogus", range: "3w" })
    ).toEqual({ person: null, actor: null, category: null, range: null, q: null });
  });

  test("q is trimmed and an all-whitespace query becomes null, not an empty-string search", () => {
    expect(parseChangesSearchParams({ q: "  " })).toEqual(
      expect.objectContaining({ q: null })
    );
    expect(parseChangesSearchParams({ q: "  jan  " })).toEqual(
      expect.objectContaining({ q: "jan" })
    );
  });

  test("q longer than 100 characters is clipped before it ever reaches the database", () => {
    const long = "a".repeat(150);
    const parsed = parseChangesSearchParams({ q: long });
    expect(parsed.q?.length).toBe(100);
  });
});

describe("validateResolvedFilter", () => {
  const base = { person: null, actor: null, category: null, q: null, since: null };

  test("a well-formed filter round-trips", () => {
    const input = { person: PERSON, actor: ACTOR, category: "finds", q: "x", since: "2026-08-01T00:00:00Z" };
    expect(validateResolvedFilter(input)).toEqual(input);
  });

  test("rejects a malformed person, actor, category or since — never silently drops one", () => {
    expect(validateResolvedFilter({ ...base, person: "nope" })).toBeNull();
    expect(validateResolvedFilter({ ...base, actor: "nope" })).toBeNull();
    expect(validateResolvedFilter({ ...base, category: "bogus" })).toBeNull();
    expect(validateResolvedFilter({ ...base, since: "not-a-date" })).toBeNull();
  });

  test("rejects the wrong JS type outright, not just a malformed string", () => {
    expect(validateResolvedFilter({ ...base, person: 12345 })).toBeNull();
    expect(validateResolvedFilter({ ...base, q: 12345 })).toBeNull();
  });

  test("trims and clips q the same way the URL parser does", () => {
    expect(validateResolvedFilter({ ...base, q: "  jan  " })?.q).toBe("jan");
    expect(validateResolvedFilter({ ...base, q: "a".repeat(150) })?.q?.length).toBe(100);
  });
});

describe("entityKindsFor", () => {
  test("null category means no filter, not an empty array", () => {
    expect(entityKindsFor(null)).toBeNull();
  });

  test("persons folds life_event in — a life event is a fact about a person, not its own filterable kind", () => {
    expect(entityKindsFor("persons")).toEqual(["person", "life_event"]);
  });

  test("medical covers both medical entity types", () => {
    expect(entityKindsFor("medical")).toEqual(["medical_condition", "medical_document"]);
  });

  test("every category maps to at least one entity_type", () => {
    for (const c of ["persons", "relations", "photos", "finds", "medical", "imports"] as const) {
      expect(entityKindsFor(c)?.length).toBeGreaterThan(0);
    }
  });
});

describe("rangeSince", () => {
  test("24h resolves to exactly 24 hours before `now`", () => {
    const now = new Date("2026-08-20T12:00:00.000Z");
    expect(rangeSince("24h", now)).toBe("2026-08-19T12:00:00.000Z");
  });

  test("each preset is strictly wider than the one before it", () => {
    const now = new Date("2026-08-20T12:00:00.000Z");
    const day = new Date(rangeSince("24h", now)).getTime();
    const week = new Date(rangeSince("7d", now)).getTime();
    const month = new Date(rangeSince("30d", now)).getTime();
    const year = new Date(rangeSince("1y", now)).getTime();
    expect(week).toBeLessThan(day);
    expect(month).toBeLessThan(week);
    expect(year).toBeLessThan(month);
  });
});

describe("filterKey", () => {
  test("every dimension changes the key — a filter that drifts here silently merges rows across filter states after a revert refresh", () => {
    const base = { person: null, actor: null, category: null, range: null, q: null } as const;
    const keys = new Set([
      filterKey(base),
      filterKey({ ...base, person: PERSON }),
      filterKey({ ...base, actor: ACTOR }),
      filterKey({ ...base, category: "photos" }),
      filterKey({ ...base, range: "30d" }),
      filterKey({ ...base, q: "jan" }),
    ]);
    expect(keys.size).toBe(6);
  });
});

describe("isFilterActive", () => {
  test("person alone does not count — it has its own dedicated heading treatment", () => {
    expect(
      isFilterActive({ person: PERSON, actor: null, category: null, range: null, q: null })
    ).toBe(false);
  });

  test("any other dimension counts", () => {
    expect(
      isFilterActive({ person: null, actor: ACTOR, category: null, range: null, q: null })
    ).toBe(true);
    expect(
      isFilterActive({ person: null, actor: null, category: "finds", range: null, q: null })
    ).toBe(true);
    expect(
      isFilterActive({ person: null, actor: null, category: null, range: "7d", q: null })
    ).toBe(true);
    expect(
      isFilterActive({ person: null, actor: null, category: null, range: null, q: "jan" })
    ).toBe(true);
  });
});

describe("filterToSearchParams", () => {
  test("an empty filter produces an empty query string", () => {
    expect(
      filterToSearchParams({ person: null, actor: null, category: null, range: null, q: null }).toString()
    ).toBe("");
  });

  test("round-trips through parseChangesSearchParams", () => {
    const filter = { person: PERSON, actor: ACTOR, category: "relations" as const, range: "7d" as const, q: "jan" };
    const params = filterToSearchParams(filter);
    const reparsed = parseChangesSearchParams(Object.fromEntries(params));
    expect(reparsed).toEqual(filter);
  });
});
