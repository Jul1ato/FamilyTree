import { describe, it, expect } from "vitest";
import {
  buildGrid,
  dayKey,
  levelFor,
  monthLabels,
  windowStart,
} from "@/lib/members/activity";

// The grid is drawn from date arithmetic, which is where the bugs live:
// a tree three weeks old, a member who joined yesterday, and the two days
// a year that aren't 24 hours long.

const NOW = new Date("2026-08-28T12:00:00Z");

describe("windowStart", () => {
  it("floors at 12 weeks so a young tree still looks like a grid", () => {
    // Tree is 3 weeks old; without the floor the grid would be 3 columns.
    const start = windowStart("2026-08-07T00:00:00Z", null, NOW);
    const weeks = Math.round((NOW.getTime() - start.getTime()) / (7 * 86_400_000));
    expect(weeks).toBeGreaterThanOrEqual(12);
    expect(weeks).toBeLessThanOrEqual(13);
  });

  it("caps at 53 weeks however old the tree is", () => {
    const start = windowStart("2019-01-01T00:00:00Z", null, NOW);
    const weeks = Math.round((NOW.getTime() - start.getTime()) / (7 * 86_400_000));
    expect(weeks).toBeLessThanOrEqual(53);
  });

  it("grows with the tree between the floor and the cap", () => {
    const young = windowStart("2026-01-01T00:00:00Z", null, NOW);
    const old = windowStart("2024-01-01T00:00:00Z", null, NOW);
    expect(old.getTime()).toBeLessThan(young.getTime());
  });

  // A member who joined last week should see their own span, not the
  // tree's four months of history they weren't part of.
  it("takes the LATER of tree-created and member-joined", () => {
    const fromTree = windowStart("2024-01-01T00:00:00Z", "2026-08-01T00:00:00Z", NOW);
    const fromJoin = windowStart(null, "2026-08-01T00:00:00Z", NOW);
    expect(dayKey(fromTree)).toBe(dayKey(fromJoin));
  });

  it("always starts on a Monday, so weekday rows line up", () => {
    for (const created of ["2026-08-07", "2026-03-03", "2025-11-30", null]) {
      const start = windowStart(created, null, NOW);
      expect(start.getDay()).toBe(1);
    }
  });

  it("survives missing and unparseable dates", () => {
    expect(windowStart(null, null, NOW).getDay()).toBe(1);
    expect(windowStart("not-a-date", null, NOW).getDay()).toBe(1);
  });
});

describe("levelFor", () => {
  it("nothing is level 0", () => {
    expect(levelFor(0, 10)).toBe(0);
    expect(levelFor(-1, 10)).toBe(0);
  });

  // Scaled to the member's own busiest day: a fixed threshold would paint
  // every square of a light contributor's grid the same shade.
  it("the busiest day is the darkest, and shading never goes backwards", () => {
    expect(levelFor(10, 10)).toBe(4);
    // A quiet day is never shaded darker than a busier one.
    let previous = 0;
    for (const n of [1, 2, 3, 5, 8, 10]) {
      const level = levelFor(n, 10);
      expect(level).toBeGreaterThanOrEqual(previous);
      previous = level;
    }
    expect(levelFor(1, 10)).toBeLessThan(4);
  });

  it("a single one-change day is visible, not invisible", () => {
    expect(levelFor(1, 1)).toBe(1);
  });

  // The real distribution this was built against: a tree whose busiest
  // day is a 138-row batch merge, with ordinary days of 1, 3 and 5. On a
  // linear scale all three ordinary days collapse to the palest shade and
  // the grid shows nothing but the one spike.
  it("separates ordinary days even when one day dwarfs them", () => {
    const busiest = 138;
    const ordinary = [levelFor(1, busiest), levelFor(3, busiest), levelFor(5, busiest)];
    expect(new Set(ordinary).size).toBeGreaterThan(1);
    expect(levelFor(138, busiest)).toBe(4);
    expect(Math.max(...ordinary)).toBeLessThan(4);
  });

  it("never leaves a real day at level 0 or above level 4", () => {
    for (const busiest of [1, 5, 138, 5000]) {
      for (const n of [1, 2, 7, 40, busiest]) {
        const level = levelFor(n, busiest);
        expect(level).toBeGreaterThanOrEqual(1);
        expect(level).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe("buildGrid", () => {
  it("puts each day's count on its own square", () => {
    const grid = buildGrid(
      [
        { day: "2026-08-27", count: 5 },
        { day: "2026-08-20", count: 2 },
      ],
      "2026-04-21T00:00:00Z",
      null,
      NOW
    );

    const cells = grid.weeks.flat().filter((c) => c.day !== null);
    expect(cells.find((c) => c.day === "2026-08-27")?.count).toBe(5);
    expect(cells.find((c) => c.day === "2026-08-20")?.count).toBe(2);
    expect(grid.total).toBe(7);
    expect(grid.activeDays).toBe(2);
    expect(grid.busiest).toBe(5);
  });

  it("every column holds exactly 7 cells", () => {
    const grid = buildGrid([], "2026-04-21T00:00:00Z", null, NOW);
    for (const week of grid.weeks) expect(week).toHaveLength(7);
  });

  it("an empty history still renders a grid, all at level 0", () => {
    const grid = buildGrid([], "2026-08-07T00:00:00Z", null, NOW);
    expect(grid.weeks.length).toBeGreaterThanOrEqual(12);
    expect(grid.total).toBe(0);
    expect(grid.activeDays).toBe(0);
    expect(grid.weeks.flat().every((c) => c.level === 0)).toBe(true);
  });

  it("counts outside the window are not smuggled into the total", () => {
    const grid = buildGrid(
      [
        { day: "2020-01-01", count: 99 },
        { day: "2026-08-27", count: 1 },
      ],
      "2026-08-07T00:00:00Z",
      null,
      NOW
    );
    expect(grid.total).toBe(1);
  });

  it("the same day arriving twice is summed, not overwritten", () => {
    const grid = buildGrid(
      [
        { day: "2026-08-27", count: 2 },
        { day: "2026-08-27", count: 3 },
      ],
      "2026-08-07T00:00:00Z",
      null,
      NOW
    );
    expect(grid.total).toBe(5);
    expect(grid.activeDays).toBe(1);
  });

  // Stepping by +24h instead of by calendar date would skip or repeat the
  // day the clocks change.
  it("walks calendar dates across a DST boundary without gaps or repeats", () => {
    // Europe/Amsterdam went to winter time on 2026-10-25.
    const now = new Date("2026-11-05T12:00:00Z");
    const grid = buildGrid([], "2026-09-01T00:00:00Z", null, now);
    const days = grid.weeks
      .flat()
      .map((c) => c.day)
      .filter((d): d is string => d !== null);

    expect(new Set(days).size).toBe(days.length);
    expect(days).toContain("2026-10-24");
    expect(days).toContain("2026-10-25");
    expect(days).toContain("2026-10-26");
  });

  it("the window ends today", () => {
    const grid = buildGrid([], "2026-08-07T00:00:00Z", null, NOW);
    expect(grid.to).toBe(dayKey(NOW));
  });
});

describe("monthLabels", () => {
  it("emits a label only where the month changes", () => {
    const grid = buildGrid([], "2026-04-21T00:00:00Z", null, NOW);
    const labels = monthLabels(grid.weeks, "en");
    const seen = labels.map((l) => l.label);
    expect(seen.length).toBe(new Set(seen).size);
    expect(labels.length).toBeGreaterThan(1);
  });

  it("ignores padding-only columns", () => {
    const labels = monthLabels(
      [[{ day: null, count: 0, level: 0 }, { day: null, count: 0, level: 0 }]],
      "en"
    );
    expect(labels).toEqual([]);
  });
});
