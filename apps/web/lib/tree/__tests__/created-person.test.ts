// A created person has to reach the payload the canvas is holding.
//
// Nothing refetches after a create — focus moves by pushState, and the
// server shell around the viewer holds no tree data — so if this patch
// drops the person, the add is invisible until the app is reloaded. One
// editor hit exactly that and added the same child three times before
// any of them appeared.

import { describe, it, expect } from "vitest";
import {
  createdRelationTuple,
  createdTreePerson,
  withCreatedPerson,
} from "../created-person";
import type { TreePayload, TreeRelation } from "../types";

const ANCHOR = "aaaaaaaa-1111-4111-8111-111111111111";
const NEW = "bbbbbbbb-2222-4222-8222-222222222222";

const newborn = createdTreePerson({
  id: NEW,
  name: "Romeijn Jack van Beek",
  firstName: "Romeijn",
  surname: "Jack van Beek",
  gender: "M",
  updatedAt: "2026-08-07T09:00:00Z",
});

function payload(): TreePayload {
  return {
    persons: [
      createdTreePerson({
        id: ANCHOR,
        name: "Jeroen van Beek",
        firstName: "Jeroen",
        surname: "van Beek",
        gender: "M",
        updatedAt: "2026-08-01T09:00:00Z",
      }),
    ],
    relations: [],
  };
}

describe("createdRelationTuple", () => {
  // kind 3 is (child, parent). Reversing it doesn't fail loudly — it
  // hangs the new person off the wrong end of the family.
  it("puts the new child first when they are the child", () => {
    expect(createdRelationTuple("child", ANCHOR, NEW)).toEqual([
      NEW, ANCHOR, 3, null, null, null, null, null,
    ]);
  });

  it("puts the anchor first when the new person is the parent", () => {
    expect(createdRelationTuple("parent", ANCHOR, NEW)).toEqual([
      ANCHOR, NEW, 3, null, null, null, null, null,
    ]);
  });

  it("sorts partner ids the way the server canonicalizes them", () => {
    const fromAnchor = createdRelationTuple("partner", ANCHOR, NEW);
    const fromNew = createdRelationTuple("partner", NEW, ANCHOR);
    expect(fromAnchor).toEqual(fromNew);
    expect(fromAnchor[0] < fromAnchor[1]).toBe(true);
    expect(fromAnchor[2]).toBe(1);
  });
});

describe("withCreatedPerson", () => {
  it("adds the person and the edge that came with them", () => {
    const rel = createdRelationTuple("child", ANCHOR, NEW);
    const next = withCreatedPerson(payload(), newborn, [rel]);
    expect(next.persons.map((p) => p.id)).toEqual([ANCHOR, NEW]);
    expect(next.relations).toEqual([rel]);
  });

  it("leaves the original payload untouched", () => {
    const before = payload();
    withCreatedPerson(before, newborn, [createdRelationTuple("child", ANCHOR, NEW)]);
    expect(before.persons).toHaveLength(1);
    expect(before.relations).toHaveLength(0);
  });

  it("returns the same object when there is nothing new — no re-index", () => {
    const rel = createdRelationTuple("child", ANCHOR, NEW);
    const first = withCreatedPerson(payload(), newborn, [rel]);
    expect(withCreatedPerson(first, newborn, [rel])).toBe(first);
  });

  it("still adds the edge when only the person was already there", () => {
    const rel = createdRelationTuple("child", ANCHOR, NEW);
    const halfDone: TreePayload = { ...payload(), persons: [...payload().persons, newborn] };
    const next = withCreatedPerson(halfDone, newborn, [rel]);
    expect(next.persons).toHaveLength(2);
    expect(next.relations).toEqual([rel]);
  });

  it("matches existing edges on (p1, p2, kind), not on their metadata", () => {
    const stored: TreeRelation = [NEW, ANCHOR, 3, "1990", "Rotterdam", null, null, null];
    const withEdge: TreePayload = { ...payload(), relations: [stored] };
    const next = withCreatedPerson(withEdge, newborn, [
      createdRelationTuple("child", ANCHOR, NEW),
    ]);
    expect(next.relations).toEqual([stored]);
  });
});

describe("createdTreePerson", () => {
  it("leaves notes null so the drawer still asks the server for details", () => {
    expect(newborn.notes).toBeNull();
  });

  it("precomputes the lowercase forms the search hot path expects", () => {
    expect(newborn.nameLower).toBe("romeijn jack van beek");
    expect(newborn.surnameLower).toBe("jack van beek");
  });

  it("carries the server's updated_at as the optimistic-lock token", () => {
    expect(newborn.updatedAt).toBe("2026-08-07T09:00:00Z");
  });
});
