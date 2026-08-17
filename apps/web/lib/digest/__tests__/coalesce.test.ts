import { describe, test, expect } from "vitest";
import { coalesceChanges } from "../coalesce";
import type { ChangeRow } from "@/lib/changes/types";

// The email this file exists to prevent said "A member deleted Romeijn
// Jack van Beek" twice, "made Meike van Esch a parent of Romeijn Jack
// van Beek" three times, and "9 added · 8 edited · 2 removed" for a week
// in which almost nothing survived. Every case below is one of the ways
// that happens.

let seq = 0;
function row(overrides: Partial<ChangeRow> = {}): ChangeRow {
  seq += 1;
  const n = String(seq).padStart(12, "0");
  return {
    id: `00000000-0000-0000-0000-${n}`,
    actor_id: "00000000-0000-0000-0000-0000000000aa",
    actor_name: "Anna",
    is_self: false,
    entity_type: "person",
    // Distinct per row unless a test says otherwise — this is the thing
    // that decides what is "the same entity".
    entity_id: `10000000-0000-0000-0000-${n}`,
    person_id: `10000000-0000-0000-0000-${n}`,
    person_name: "Jan",
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    // Monotonic across the whole file: order inside an entity is what
    // decides what netted to what.
    created_at: new Date(Date.UTC(2026, 6, 21, 10, 0, 0) + seq * 1000).toISOString(),
    ...overrides,
  };
}

/** Several rows about one entity. */
function about(entityId: string, ...rows: Array<Partial<ChangeRow>>): ChangeRow[] {
  return rows.map((r) => row({ entity_id: entityId, person_id: entityId, ...r }));
}

describe("coalesceChanges netting", () => {
  test("added and removed again inside the window is churn, not both", () => {
    const week = coalesceChanges(
      about("e1", { action: "insert" }, { action: "delete" })
    );
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].net).toBe("churn");
    expect(week.counts).toEqual({ added: 0, edited: 0, removed: 0 });
    expect(week.churned).toBe(1);
  });

  test("edits in between don't rescue it from being churn", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { action: "insert" },
        { action: "update", changes: { nickname: { o: "", n: "Jantje" } } },
        { action: "delete" }
      )
    );
    expect(week.groups[0].net).toBe("churn");
    expect(week.rawTotal).toBe(3);
  });

  test("an addition followed by edits is one addition, with the final value", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { action: "insert", changes: { surname: { n: "de Groot" } } },
        { action: "update", changes: { surname: { o: "de Groot", n: "De Groot" } } }
      )
    );
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].net).toBe("added");
    expect(week.groups[0].representative.action).toBe("insert");
    expect(week.groups[0].representative.changes).toEqual({
      surname: { n: "De Groot" },
    });
    expect(week.counts.added).toBe(1);
    expect(week.counts.edited).toBe(0);
  });

  test("a deletion of something that already existed is a removal", () => {
    const week = coalesceChanges(
      about("e1", { action: "update" }, { action: "delete" })
    );
    expect(week.groups[0].net).toBe("removed");
    // Not also an edit: polishing a record and then deleting it is one
    // piece of news, and it is the deletion.
    expect(week.counts).toEqual({ added: 0, edited: 0, removed: 1 });
  });
});

describe("coalesceChanges diffs", () => {
  test("a field edited and put back is not a change", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { changes: { nickname: { o: "Jantje", n: "Jan" } } },
        { changes: { nickname: { o: "Jan", n: "Jantje" } } }
      )
    );
    expect(week.groups).toHaveLength(0);
    expect(week.counts.edited).toBe(0);
  });

  test("a reverted field drops out; the rest of the diff stays", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { changes: { nickname: { o: "Jantje", n: "Jan" }, surname: { o: "A", n: "B" } } },
        { changes: { nickname: { o: "Jan", n: "Jantje" } } }
      )
    );
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].representative.changes).toEqual({
      surname: { o: "A", n: "B" },
    });
  });

  test("the merged diff spans the whole week, not the last edit", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { changes: { firstname: { o: "Jan", n: "Johan" } } },
        { changes: { firstname: { o: "Johan", n: "Johannes" } } }
      )
    );
    expect(week.groups[0].representative.changes).toEqual({
      firstname: { o: "Jan", n: "Johannes" },
    });
  });

  test("notes stay an unquotable marker once any edit was one", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { changes: { notes: { changed: true } } },
        { changes: { notes: { changed: true } } }
      )
    );
    expect(week.groups[0].representative.changes).toEqual({
      notes: { changed: true },
    });
  });

  test("a sensitive row redacts the whole group, merged diff included", () => {
    const week = coalesceChanges(
      about(
        "e1",
        {
          entity_type: "medical_condition",
          action: "insert",
          is_sensitive: true,
          changes: { diagnosis: { n: "something private" } },
        },
        {
          entity_type: "medical_condition",
          is_sensitive: false,
          changes: { severity: { o: "1", n: "2" } },
        }
      )
    );
    expect(week.groups[0].representative.is_sensitive).toBe(true);
    expect(week.groups[0].representative.changes).toBeNull();
    expect(JSON.stringify(week)).not.toContain("something private");
    expect(JSON.stringify(week)).not.toContain("severity");
  });

  test("a group that is only sensitive edits still counts as an edit", () => {
    const week = coalesceChanges(
      about("e1", {
        entity_type: "medical_condition",
        is_sensitive: true,
        changes: null,
      })
    );
    expect(week.groups).toHaveLength(1);
    expect(week.counts.edited).toBe(1);
  });
});

describe("coalesceChanges display dedup", () => {
  const parentEdge = (entityId: string, actorId = "a1"): Partial<ChangeRow> => ({
    entity_type: "relation",
    entity_label: "parent_child",
    entity_id: entityId,
    person_id: "child-1",
    person_name: "Romeijn Jack van Beek",
    related_person_id: "parent-1",
    related_person_name: "Meike van Esch",
    action: "insert",
    actor_id: actorId,
    actor_name: "julian",
  });

  test("three edges that read as one sentence become one line with a count", () => {
    const week = coalesceChanges([
      row(parentEdge("r1")),
      row(parentEdge("r2")),
      row(parentEdge("r3")),
    ]);
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].occurrences).toBe(3);
    // Three edges really were added — the line says so once, the count
    // stays honest.
    expect(week.counts.added).toBe(3);
  });

  test("the same sentence from two members stays two lines", () => {
    const week = coalesceChanges([
      row(parentEdge("r1", "a1")),
      row({ ...parentEdge("r2", "a2"), actor_name: "Bram" }),
    ]);
    expect(week.groups).toHaveLength(2);
  });

  test("re-parenting churn disappears and the surviving edge is one line", () => {
    const week = coalesceChanges([
      ...about("r1", parentEdge("r1"), { ...parentEdge("r1"), action: "delete" }),
      ...about("r2", parentEdge("r2"), { ...parentEdge("r2"), action: "delete" }),
      row(parentEdge("r3")),
    ]);
    const kept = week.groups.filter((g) => g.net !== "churn");
    expect(kept).toHaveLength(1);
    expect(kept[0].occurrences).toBe(1);
    expect(week.counts).toEqual({ added: 1, edited: 0, removed: 0 });
    expect(week.churned).toBe(2);
  });

  // The trigger doesn't log the cascade, so these edges have an insert
  // row and no delete row and would otherwise be reported as this
  // week's news about somebody who is not in the tree.
  test("links to a person who churned go with them", () => {
    const week = coalesceChanges([
      ...about("p-gone", { action: "insert" }, { action: "delete" }),
      row({
        entity_type: "relation",
        entity_label: "parent_child",
        entity_id: "r1",
        action: "insert",
        person_id: "p-gone",
        person_name: "Romeijn",
        related_person_id: "p-live",
        related_person_name: "Meike",
      }),
    ]);
    expect(week.groups.filter((g) => g.net !== "churn")).toHaveLength(0);
    expect(week.counts.added).toBe(0);
  });

  test("the same is true for a person who was deleted outright", () => {
    const week = coalesceChanges([
      ...about("p-gone", { action: "delete", person_name: "Oud" }),
      row({
        entity_type: "life_event",
        entity_id: "e9",
        action: "insert",
        person_id: "p-gone",
        person_name: "Oud",
      }),
    ]);
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].net).toBe("removed");
    expect(week.counts).toEqual({ added: 0, edited: 0, removed: 1 });
  });

  test("links between people who are still there are untouched", () => {
    const week = coalesceChanges([
      row({ entity_id: "p-live", person_id: "p-live", action: "insert" }),
      row({
        entity_type: "relation",
        entity_label: "parent_child",
        entity_id: "r1",
        action: "insert",
        person_id: "p-live",
        related_person_id: "p-other",
      }),
    ]);
    expect(week.counts.added).toBe(2);
  });

  test("two different people are never merged", () => {
    const week = coalesceChanges([
      row({ action: "insert", person_name: "Jan" }),
      row({ action: "insert", person_name: "Piet" }),
    ]);
    expect(week.groups).toHaveLength(2);
    expect(week.counts.added).toBe(2);
  });
});

describe("coalesceChanges attribution", () => {
  test("an addition is credited to whoever added it, not to the last editor", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { action: "insert", actor_id: "a1", actor_name: "Anna" },
        { action: "update", actor_id: "b1", actor_name: "Bram" }
      )
    );
    expect(week.groups[0].representative.actor_name).toBe("Anna");
  });

  test("the name is the one the tree has now, not the one it was added under", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { action: "insert", person_name: "Jan" },
        { action: "update", person_name: "Johannes" }
      )
    );
    expect(week.groups[0].representative.person_name).toBe("Johannes");
  });

  test("ranking follows the last touch, not the first", () => {
    const week = coalesceChanges(
      about(
        "e1",
        { action: "insert", created_at: "2026-07-21T09:00:00Z" },
        { action: "update", created_at: "2026-07-24T09:00:00Z" }
      )
    );
    expect(week.groups[0].representative.created_at).toBe("2026-07-24T09:00:00Z");
  });
});

describe("coalesceChanges passthrough and safety", () => {
  test("an import keeps its summary and counts as an addition", () => {
    const week = coalesceChanges([
      row({
        entity_type: "tree",
        entity_id: null,
        person_id: null,
        action: "import",
        changes: { persons: 1300, relations: 2400 },
      }),
    ]);
    expect(week.groups[0].representative.action).toBe("import");
    expect(week.groups[0].representative.changes).toEqual({
      persons: 1300,
      relations: 2400,
    });
    expect(week.counts.added).toBe(1);
  });

  test("rows without an entity_id each stand alone", () => {
    const week = coalesceChanges([
      row({ entity_type: "tree", entity_id: null, action: "import", changes: null }),
      row({ entity_type: "tree", entity_id: null, action: "import", changes: null }),
    ]);
    expect(week.groups).toHaveLength(2);
  });

  test("an empty window nets to nothing", () => {
    expect(coalesceChanges([])).toEqual({
      groups: [],
      counts: { added: 0, edited: 0, removed: 0 },
      churned: 0,
      rawTotal: 0,
    });
  });

  test("the caller's array is neither reordered nor rewritten", () => {
    const rows = about(
      "e1",
      { action: "insert", created_at: "2026-07-24T09:00:00Z" },
      { action: "update", created_at: "2026-07-21T09:00:00Z" }
    );
    const before = JSON.stringify(rows);
    coalesceChanges(rows);
    expect(JSON.stringify(rows)).toBe(before);
  });

  test("the week that produced the bad email reports what survived", () => {
    // One person added and deleted again, his two parent edges with him,
    // a second person genuinely added, one genuine edit, one genuine
    // deletion — the log has eleven rows and the week has three facts.
    const rows = [
      ...about("p-romeijn", { action: "insert" }, { action: "delete" }),
      ...about(
        "r-1",
        { entity_type: "relation", entity_label: "parent_child", action: "insert" },
        { entity_type: "relation", entity_label: "parent_child", action: "delete" }
      ),
      ...about(
        "r-2",
        { entity_type: "relation", entity_label: "parent_child", action: "insert" },
        { entity_type: "relation", entity_label: "parent_child", action: "delete" }
      ),
      ...about("p-meike", { action: "insert" }, { action: "update" }),
      ...about(
        "p-jeroen",
        { action: "update", changes: { nickname: { o: "", n: "Jer" } } },
        { action: "update", changes: { surname: { o: "Beek", n: "van Beek" } } }
      ),
      ...about("p-oud", { action: "delete" }),
    ];
    const week = coalesceChanges(rows);
    expect(week.rawTotal).toBe(11);
    expect(week.counts).toEqual({ added: 1, edited: 1, removed: 1 });
    expect(week.churned).toBe(3);
  });
});

describe("coalesceChanges — record_hint decisions", () => {
  function hintRow(overrides: Partial<ChangeRow> = {}): ChangeRow {
    return row({
      entity_type: "record_hint",
      action: "update",
      entity_label: "Geboorte",
      changes: {
        decision: "accepted",
        eventplace: "'s-Gravenhage",
        archive: "AlleFriezen",
      },
      ...overrides,
    });
  }

  test("a dismissal never reaches the mail — it's not family news", () => {
    const week = coalesceChanges([hintRow({ changes: { decision: "dismissed" } })]);
    expect(week.groups).toHaveLength(0);
    // rawTotal counts what the caller handed in, same as every other
    // filter this function applies — the row was real, just not mailed.
    expect(week.rawTotal).toBe(1);
  });

  test("a restore (a dismissal reversed) is filtered the same way", () => {
    const week = coalesceChanges([hintRow({ changes: { decision: "restored" } })]);
    expect(week.groups).toHaveLength(0);
  });

  test("an acceptance survives with its flat changes shape intact", () => {
    const week = coalesceChanges([hintRow()]);
    expect(week.groups).toHaveLength(1);
    expect(week.groups[0].net).toBe("edited");
    // The point of this test: mergeDiffs is built for {o,n} pairs and
    // would otherwise silently discard every field here, since none of
    // decision/eventplace/archive look like a before/after diff entry.
    expect(week.groups[0].representative.changes).toEqual({
      decision: "accepted",
      eventplace: "'s-Gravenhage",
      archive: "AlleFriezen",
    });
  });

  test("a mixed window keeps only the accepted rows, one group each", () => {
    const week = coalesceChanges([
      hintRow({ entity_id: "h-1", changes: { decision: "accepted" } }),
      hintRow({ entity_id: "h-2", changes: { decision: "dismissed" } }),
      hintRow({ entity_id: "h-3", changes: { decision: "accepted" } }),
    ]);
    expect(week.groups).toHaveLength(2);
    expect(week.rawTotal).toBe(3);
  });
});
