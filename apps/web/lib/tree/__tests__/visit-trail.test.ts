import { describe, test, expect } from "vitest";
import { appendToTrail, focusFromTreePath, trailFromHistoryState, TRAIL_MAX } from "../visit-trail";

describe("focusFromTreePath", () => {
  const person = "b0ba9bd4-671e-45af-8dcb-7d6a19ea96dd";
  const base = "/t/current-tree/tree-v6";
  test("restores a native-history focal instead of stale cached page props", () => {
    expect(focusFromTreePath(`${base}/${person}`, base, "old-focal")).toBe(person);
  });
  test("does not treat another page or another tree's UUID as this tree's focal", () => {
    for (const path of [`/t/current-tree/sources/${person}`, `/t/other-tree/tree-v6/${person}`, `${base}/${person}/edit`, `${base}/not-a-person`]) {
      expect(focusFromTreePath(path, base, "old-focal")).toBe("old-focal");
    }
  });
  test("scopes share history to the exact share and falls back on its root route", () => {
    expect(focusFromTreePath(`/share/code/${person}/`, "/share/code", "root")).toBe(person);
    expect(focusFromTreePath(`/share/other/${person}`, "/share/code", "root")).toBe("root");
    expect(focusFromTreePath("/share/code", "/share/code", "root")).toBe("root");
  });
});

describe("appendToTrail", () => {
  test("appends a person not seen before", () => {
    expect(appendToTrail(["a"], "b")).toEqual(["a", "b"]);
    expect(appendToTrail(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  });

  test("revisiting truncates back to that person instead of duplicating", () => {
    // A → B → C, then clicking A: the trail is where two back-clicks
    // would have left it, not ["a","b","c","a"].
    expect(appendToTrail(["a", "b", "c"], "a")).toEqual(["a"]);
    expect(appendToTrail(["a", "b", "c"], "b")).toEqual(["a", "b"]);
  });

  test("clicking the person already in view is a no-op", () => {
    expect(appendToTrail(["a", "b"], "b")).toEqual(["a", "b"]);
  });

  test("bouncing between two people can't grow the trail", () => {
    let trail = ["a"];
    for (let i = 0; i < 50; i++) {
      trail = appendToTrail(trail, i % 2 === 0 ? "b" : "a");
    }
    expect(trail.length).toBeLessThanOrEqual(2);
  });

  test("drops the oldest step past the cap", () => {
    let trail: string[] = [];
    for (let i = 0; i < TRAIL_MAX + 5; i++) trail = appendToTrail(trail, `p${i}`);
    expect(trail).toHaveLength(TRAIL_MAX);
    expect(trail[0]).toBe("p5");
    expect(trail[trail.length - 1]).toBe(`p${TRAIL_MAX + 4}`);
  });

  test("never mutates the trail it was given", () => {
    const before = ["a", "b", "c"];
    appendToTrail(before, "b");
    appendToTrail(before, "d");
    expect(before).toEqual(["a", "b", "c"]);
  });
});

describe("trailFromHistoryState", () => {
  test("reads back a trail we pushed", () => {
    expect(trailFromHistoryState({ ftTrail: ["a", "b"] }, "b")).toEqual([
      "a",
      "b",
    ]);
  });

  test("falls back for entries without a trail", () => {
    // Next.js's own history entries, and anything a previous deploy or
    // another app on the origin wrote.
    expect(trailFromHistoryState(null, "x")).toEqual(["x"]);
    expect(trailFromHistoryState(undefined, "x")).toEqual(["x"]);
    expect(trailFromHistoryState({ __NA: true }, "x")).toEqual(["x"]);
    expect(trailFromHistoryState({ ftTrail: "a,b" }, "x")).toEqual(["x"]);
    expect(trailFromHistoryState({ ftTrail: [1, 2] }, "x")).toEqual(["x"]);
  });
});
