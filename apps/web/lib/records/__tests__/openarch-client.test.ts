import { describe, expect, it } from "vitest";
import {
  externalIdOf,
  parseMatchDocs,
  parseRecordUri,
  parseSearchDocs,
} from "../providers/openarch-client";
import searchFixture from "./fixtures/openarch-search.json";
import matchFixture from "./fixtures/openarch-match.json";

// search.json and match.json are NOT A2A — verified live, both endpoints
// answer with a flat summary row per hit. These tests pin that shape
// against unedited responses so a future change to either parser is
// caught against real data, not a hand-built guess at it.

describe("parseRecordUri", () => {
  it("reads the archive code and identifier out of a permalink", () => {
    expect(
      parseRecordUri("https://www.openarchieven.nl/frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47")
    ).toEqual({ archiveCode: "frl", identifier: "0cd78bdf-1c0b-21ec-2628-bd30ddc44b47" });
  });

  it("reads through a trailing language segment", () => {
    expect(
      parseRecordUri("https://www.openarchieven.nl/brd:6c39416a-bca1-58ae-6397-3fc2e370c0ee/en")
    ).toEqual({ archiveCode: "brd", identifier: "6c39416a-bca1-58ae-6397-3fc2e370c0ee" });
  });

  it("reads a bare code:identifier pair", () => {
    expect(parseRecordUri("gra:8af6d686-458e-e7ad-1ced-07f091dcd1c2")).toEqual({
      archiveCode: "gra",
      identifier: "8af6d686-458e-e7ad-1ced-07f091dcd1c2",
    });
  });

  it("returns null for a string with no archive:identifier pair", () => {
    expect(parseRecordUri("https://www.openarchieven.nl/")).toBeNull();
    expect(parseRecordUri("")).toBeNull();
  });
});

describe("externalIdOf", () => {
  it("lowercases and joins", () => {
    expect(externalIdOf("FRL", "0CD78BDF-1C0B")).toBe("frl:0cd78bdf-1c0b");
  });
});

describe("parseSearchDocs", () => {
  it("reads the flat summary row search.json actually answers with", () => {
    const docs = parseSearchDocs(searchFixture);
    expect(docs.length).toBeGreaterThan(0);
    const first = docs[0];
    expect(first.archiveCode).toBe("brd");
    expect(first.identifier).toBe("6c39416a-bca1-58ae-6397-3fc2e370c0ee");
    expect(first.archive).toBeTruthy();
    expect(first.place).toBeTruthy();
  });

  it("returns nothing for a body with no docs", () => {
    expect(parseSearchDocs({})).toEqual([]);
    expect(parseSearchDocs(null)).toEqual([]);
  });
});

describe("parseMatchDocs", () => {
  it("reads match.json's rows, which carry archive_code but not a bare identifier", () => {
    const docs = parseMatchDocs(matchFixture);
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      expect(doc.archiveCode).toBeTruthy();
      expect(doc.identifier).toBeTruthy();
    }
    // No event year anywhere in a match.json row — verified live. Only
    // eventplace survives, which is why hints.ts's floodGuard leans on
    // place corroboration rather than a lifespan check.
    expect(JSON.stringify(matchFixture)).not.toMatch(/"eventdate"/);
  });

  it("returns nothing for a body with no docs", () => {
    expect(parseMatchDocs({})).toEqual([]);
  });
});
