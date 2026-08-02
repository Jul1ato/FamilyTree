import { describe, test, expect } from "vitest";
import { buildIndexes, partnerEdgeKey } from "../indexes";
import { normalizeTreePayload } from "../fetch";
import type { TreePayload, TreeRelation } from "../types";

// The relation tuple has grown 3 → 5 (migration 0021) → 6 (0037) → 8
// (0044). Payloads cached in IndexedDB survive across deploys, so every
// historical width has to keep working: the client reads a missing slot
// as `undefined`, which must behave exactly like `null`.
//
// `as unknown as TreeRelation` is deliberate — the point of these cases
// is tuples that no longer typecheck against the current width.

function payload(relations: unknown[]): TreePayload {
  return {
    persons: [
      { id: "a" } as TreePayload["persons"][number],
      { id: "b" } as TreePayload["persons"][number],
    ],
    relations: relations as TreeRelation[],
  };
}

describe("buildIndexes: legacy tuple widths", () => {
  test("3-slot tuple (pre-0021) — partner edge with no metadata", () => {
    const idx = buildIndexes(payload([["a", "b", 1]]));
    expect(idx.partnersOf.get("a")).toEqual(["b"]);
    expect(idx.partnersOf.get("b")).toEqual(["a"]);
    // Nothing to record, so no edge entry at all.
    expect(idx.partnerMarriage.size).toBe(0);
  });

  test("5-slot tuple (0021) — marriage date and place, never ended", () => {
    const idx = buildIndexes(payload([["a", "b", 1, "1948-06-01", "Brielle"]]));
    const edge = idx.partnerMarriage.get(partnerEdgeKey("a", "b"));
    expect(edge).toEqual({
      date: "1948-06-01",
      place: "Brielle",
      isEnded: false,
      endDate: null,
      endPlace: null,
      relationshipType: null,
      isLivesWithKind: false,
    });
  });

  test("6-slot tuple (0037) — ended, no place or type on the wire yet", () => {
    const idx = buildIndexes(
      payload([["a", "b", 1, "1948-06-01", "Brielle", "1975-03-12"]])
    );
    const edge = idx.partnerMarriage.get(partnerEdgeKey("a", "b"))!;
    expect(edge.isEnded).toBe(true);
    expect(edge.endDate).toBe("1975-03-12");
    expect(edge.endPlace).toBeNull();
    expect(edge.relationshipType).toBeNull();
  });

  test('6-slot tuple with "" — ended, date unknown', () => {
    const idx = buildIndexes(payload([["a", "b", 1, null, null, ""]]));
    const edge = idx.partnerMarriage.get(partnerEdgeKey("a", "b"))!;
    expect(edge.isEnded).toBe(true);
    expect(edge.endDate).toBeNull();
  });

  test("8-slot tuple (0044) — end place and relationship type", () => {
    const idx = buildIndexes(
      payload([
        [
          "a",
          "b",
          1,
          "1948-06-01",
          "Brielle",
          "1975-03-12",
          "Rotterdam",
          "married",
        ],
      ])
    );
    expect(idx.partnerMarriage.get(partnerEdgeKey("a", "b"))).toEqual({
      date: "1948-06-01",
      place: "Brielle",
      isEnded: true,
      endDate: "1975-03-12",
      endPlace: "Rotterdam",
      relationshipType: "married",
      isLivesWithKind: false,
    });
  });

  test("a type alone is enough to record an edge", () => {
    // A LAT relationship typically has no date and no place — without
    // this the drawer would fall back to rendering it as "tr.".
    const idx = buildIndexes(
      payload([["a", "b", 1, null, null, null, null, "lat"]])
    );
    expect(idx.partnerMarriage.get(partnerEdgeKey("a", "b"))?.relationshipType).toBe(
      "lat"
    );
  });

  test('a partner row typed "living_together" is still an editable partner', () => {
    // HZB RELATIE=9 maps to relationship_type='living_together' on a
    // kind=1 partner row. That is NOT the same as DB kind 9, and the
    // drawer must not confuse the two — keying "can I edit this?" off
    // the type string would strip the buttons from a real partner edge.
    const idx = buildIndexes(
      payload([["a", "b", 1, null, null, null, null, "living_together"]])
    );
    const edge = idx.partnerMarriage.get(partnerEdgeKey("a", "b"))!;
    expect(edge.relationshipType).toBe("living_together");
    expect(edge.isLivesWithKind).toBe(false);
  });
});

describe("buildIndexes: lives_with", () => {
  test("gets a synthetic living_together entry", () => {
    // kind 9 is its own DB relation kind, so its type is implied rather
    // than stored in relationship_type.
    const idx = buildIndexes(payload([["a", "b", 9, null, null, null, null, null]]));
    expect(idx.partnersOf.get("a")).toEqual(["b"]);
    expect(idx.partnerMarriage.get(partnerEdgeKey("a", "b"))).toEqual({
      date: null,
      place: null,
      isEnded: false,
      endDate: null,
      endPlace: null,
      relationshipType: "living_together",
      isLivesWithKind: true,
    });
  });
});

describe("buildIndexes: parent_child", () => {
  test("p1 is the child of p2", () => {
    const idx = buildIndexes(payload([["a", "b", 3, null, null, null, null, null]]));
    expect(idx.parentsOf.get("a")).toEqual(["b"]);
    expect(idx.childrenOf.get("b")).toEqual(["a"]);
    expect(idx.partnerMarriage.size).toBe(0);
  });
});

describe("normalizeTreePayload: RPC tuple widths", () => {
  test("an old 6-slot RPC response normalizes to 8 slots", () => {
    const out = normalizeTreePayload({
      persons: [],
      relations: [["a", "b", "partner", "1948-06-01", "Brielle", "1975"]] as never,
    });
    expect(out.relations[0]).toEqual([
      "a",
      "b",
      1,
      "1948-06-01",
      "Brielle",
      "1975",
      null,
      null,
    ]);
  });

  test("the 8-slot response carries end place and type through", () => {
    const out = normalizeTreePayload({
      persons: [],
      relations: [
        ["a", "b", "partner", null, null, "1975-03-12", "Rotterdam", "church_married"],
      ] as never,
    });
    expect(out.relations[0]).toEqual([
      "a",
      "b",
      1,
      null,
      null,
      "1975-03-12",
      "Rotterdam",
      "church_married",
    ]);
  });

  test("an undecodable end date degrades to '' rather than dropping the flag", () => {
    const out = normalizeTreePayload({
      persons: [],
      relations: [["a", "b", "partner", null, null, "32462210", null, null]] as never,
    });
    expect(out.relations[0][5]).toBe("");
    expect(buildIndexes(out).partnerMarriage.get(partnerEdgeKey("a", "b"))?.isEnded).toBe(
      true
    );
  });
});
