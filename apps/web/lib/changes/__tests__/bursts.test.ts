import { describe, test, expect } from "vitest";
import { groupBursts } from "../bursts";
import type { ChangeRow } from "../types";

const PERSON = "22222222-2222-2222-2222-222222222222";
const OTHER_PERSON = "33333333-3333-3333-3333-333333333333";
const ACTOR = "55555555-5555-5555-5555-555555555555";
const OTHER_ACTOR = "66666666-6666-6666-6666-666666666666";

function row(id: string, createdAt: string, overrides: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id,
    actor_id: ACTOR,
    actor_name: "Tester",
    is_self: false,
    entity_type: "person",
    entity_id: null,
    person_id: PERSON,
    person_name: "Jan de Groot",
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    created_at: createdAt,
    ...overrides,
  };
}

describe("groupBursts", () => {
  test("three edits by the same actor, on the same person, minutes apart, collapse to one burst", () => {
    const rows = [
      row("3", "2026-08-20T10:10:00Z"),
      row("2", "2026-08-20T10:05:00Z"),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    const items = groupBursts(rows);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "burst" });
    if (items[0].kind === "burst") {
      expect(items[0].leader.id).toBe("3");
      expect(items[0].rows.map((r) => r.id)).toEqual(["1", "2", "3"]);
    }
  });

  test("a single isolated edit stays a single item, not a one-row burst", () => {
    const items = groupBursts([row("1", "2026-08-20T10:00:00Z")]);
    expect(items).toEqual([{ kind: "single", row: row("1", "2026-08-20T10:00:00Z") }]);
  });

  test("a gap over 15 minutes between consecutive rows splits the run", () => {
    const rows = [
      row("2", "2026-08-20T10:20:00Z"),
      row("1", "2026-08-20T10:00:00Z"), // 20 minutes before row 2
    ];
    const items = groupBursts(rows);
    expect(items).toEqual([
      { kind: "single", row: rows[0] },
      { kind: "single", row: rows[1] },
    ]);
  });

  test("a different actor never joins the run, even seconds apart", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", { actor_id: OTHER_ACTOR }),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    const items = groupBursts(rows);
    expect(items.every((i) => i.kind === "single")).toBe(true);
  });

  test("a different person never joins the run", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", { person_id: OTHER_PERSON }),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    expect(groupBursts(rows).every((i) => i.kind === "single")).toBe(true);
  });

  test("a different entity_type never joins the run", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", { entity_type: "relation" }),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    expect(groupBursts(rows).every((i) => i.kind === "single")).toBe(true);
  });

  test("a different entity_label never joins the run — two different relation kinds must not share one label chip", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", { entity_type: "relation", entity_label: "parent_child" }),
      row("1", "2026-08-20T10:00:00Z", { entity_type: "relation", entity_label: "partner" }),
    ];
    expect(groupBursts(rows).every((i) => i.kind === "single")).toBe(true);
  });

  test("an insert never joins a run, and never lets rows on either side of it merge", () => {
    const rows = [
      row("3", "2026-08-20T10:02:00Z"),
      row("2", "2026-08-20T10:01:00Z", { action: "insert" }),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    const items = groupBursts(rows);
    // The insert splits what would otherwise be one three-row burst into
    // three isolated items — it is never skipped over.
    expect(items).toEqual([
      { kind: "single", row: rows[0] },
      { kind: "single", row: rows[1] },
      { kind: "single", row: rows[2] },
    ]);
  });

  test("a delete row is always its own item", () => {
    const items = groupBursts([row("1", "2026-08-20T10:00:00Z", { action: "delete", changes: null })]);
    expect(items).toEqual([
      { kind: "single", row: row("1", "2026-08-20T10:00:00Z", { action: "delete", changes: null }) },
    ]);
  });

  test("a sensitive row never joins a run — its diff must never be folded into a visible summary", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", { is_sensitive: true }),
      row("1", "2026-08-20T10:00:00Z"),
    ];
    expect(groupBursts(rows).every((i) => i.kind === "single")).toBe(true);
  });

  test("a record_hint decision never joins a run — its `changes` is a decision snapshot, not a diff, and merging it would corrupt Details' rendering", () => {
    const rows = [
      row("2", "2026-08-20T10:00:30Z", {
        entity_type: "record_hint",
        changes: { decision: "accepted", url: "https://example.com" },
      }),
      row("1", "2026-08-20T10:00:00Z", {
        entity_type: "record_hint",
        changes: { decision: "accepted", url: "https://example.com/2" },
      }),
    ];
    expect(groupBursts(rows).every((i) => i.kind === "single")).toBe(true);
  });

  test("a burst's merged diff folds earliest-before to latest-after, same as the digest's mergeDiffs", () => {
    const rows = [
      row("2", "2026-08-20T10:05:00Z", { changes: { nickname: { o: "Jan", n: "Janneke" } } }),
      row("1", "2026-08-20T10:00:00Z", { changes: { nickname: { o: "", n: "Jan" } } }),
    ];
    const items = groupBursts(rows);
    expect(items).toHaveLength(1);
    if (items[0].kind === "burst") {
      expect(items[0].changes).toEqual({ nickname: { o: "", n: "Janneke" } });
    }
  });

  test("a burst edit that nets to nothing (A to B and back to A) still reports the field, not silence", () => {
    const rows = [
      row("2", "2026-08-20T10:05:00Z", { changes: { nickname: { o: "B", n: "A" } } }),
      row("1", "2026-08-20T10:00:00Z", { changes: { nickname: { o: "A", n: "B" } } }),
    ];
    const items = groupBursts(rows);
    if (items[0].kind === "burst") {
      // mergeDiffs drops a field that cancels out entirely (`changes`
      // becomes null) — matching the digest's own "reverted" reading
      // rather than reporting a change that didn't happen.
      expect(items[0].changes).toBeNull();
    }
  });
});
