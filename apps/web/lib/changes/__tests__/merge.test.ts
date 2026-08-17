import { describe, test, expect } from "vitest";
import { appendOlder, mergeDeletedState, reconcileRefresh } from "../merge";
import type { ChangeRow } from "../types";

function row(id: string, createdAt: string, overrides: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id,
    actor_id: null,
    actor_name: "Tester",
    is_self: false,
    entity_type: "person",
    entity_id: null,
    person_id: null,
    person_name: null,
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

describe("appendOlder", () => {
  test("appends fetched rows after the current ones", () => {
    const current = [row("1", "2026-08-10T00:00:00Z")];
    const fetched = [row("2", "2026-08-09T00:00:00Z")];
    expect(appendOlder(current, fetched)).toEqual([...current, ...fetched]);
  });

  test("drops rows already on screen instead of duplicating them — pins the 'same items again' regression", () => {
    const current = [row("1", "2026-08-10T00:00:00Z"), row("2", "2026-08-09T00:00:00Z")];
    // A double click, or React StrictMode's double effect invocation,
    // fetching the same page twice.
    const fetched = [row("2", "2026-08-09T00:00:00Z"), row("3", "2026-08-08T00:00:00Z")];
    expect(appendOlder(current, fetched)).toEqual([...current, row("3", "2026-08-08T00:00:00Z")]);
  });

  test("current wins on a shared id", () => {
    const current = [row("1", "2026-08-10T00:00:00Z", { person_name: "on screen" })];
    const fetched = [row("1", "2026-08-10T00:00:00Z", { person_name: "refetched" })];
    expect(appendOlder(current, fetched)[0].person_name).toBe("on screen");
  });
});

describe("reconcileRefresh", () => {
  test("prepends the fresh page ahead of the older tail", () => {
    const fresh = [row("3", "2026-08-11T00:00:00Z")];
    const accumulated = [row("2", "2026-08-10T00:00:00Z"), row("1", "2026-08-09T00:00:00Z")];
    expect(reconcileRefresh(fresh, accumulated)).toEqual([...fresh, ...accumulated]);
  });

  test("fresh wins on a shared id — a revert can change what a row says", () => {
    const fresh = [row("2", "2026-08-10T00:00:00Z", { person_name: "reverted" })];
    const accumulated = [
      row("2", "2026-08-10T00:00:00Z", { person_name: "stale" }),
      row("1", "2026-08-09T00:00:00Z"),
    ];
    const result = reconcileRefresh(fresh, accumulated);
    expect(result).toEqual([
      row("2", "2026-08-10T00:00:00Z", { person_name: "reverted" }),
      row("1", "2026-08-09T00:00:00Z"),
    ]);
  });

  test("is idempotent — reconciling against its own output changes nothing", () => {
    const fresh = [row("2", "2026-08-10T00:00:00Z")];
    const accumulated = [row("2", "2026-08-10T00:00:00Z"), row("1", "2026-08-09T00:00:00Z")];
    const once = reconcileRefresh(fresh, accumulated);
    const twice = reconcileRefresh(fresh, once);
    expect(twice).toEqual(once);
  });
});

describe("mergeDeletedState", () => {
  test("newer wins on a shared id — a revert can flip trash to restored", () => {
    const older = { "p-1": "trash" as const, "p-2": "gone" as const };
    const newer = { "p-1": "restored" as const };
    expect(mergeDeletedState(older, newer)).toEqual({
      "p-1": "restored",
      "p-2": "gone",
    });
  });
});
