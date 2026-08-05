import { describe, test, expect } from "vitest";
import { cadenceWindow, weekIndex } from "../cadence";
import { weekWindow } from "../window";
import {
  settingsFromRow,
  normalizeRoles,
  TREE_EMAIL_DEFAULTS,
} from "../tree-email-settings";

const iso = (d: Date) => d.toISOString();
const untilOf = (freq: Parameters<typeof cadenceWindow>[0], at: string) =>
  iso(cadenceWindow(freq, Date.parse(at))!.until);

const DAY = 86_400_000;

// 2026-08-03 is a Monday, and weekIndex says it is an even one — so it
// is a fortnight boundary as well as a week boundary.
const MON = Date.parse("2026-08-03T08:00:00Z");

describe("cadenceWindow: off", () => {
  test("has no window at all", () => {
    expect(cadenceWindow("off", MON)).toBeNull();
  });
});

describe("cadenceWindow: daily", () => {
  test("covers yesterday, ending at today's UTC midnight", () => {
    const w = cadenceWindow("daily", MON)!;
    expect(iso(w.until)).toBe("2026-08-03T00:00:00.000Z");
    expect(iso(w.since)).toBe("2026-08-02T00:00:00.000Z");
  });

  test("every run within one UTC day computes one key", () => {
    const keys = [
      "2026-08-03T00:00:00Z",
      "2026-08-03T08:00:00Z", // on schedule
      "2026-08-03T23:59:59Z", // a very late retry
    ].map((at) => untilOf("daily", at));
    expect(new Set(keys).size).toBe(1);
  });

  test("the next UTC day is a new period", () => {
    expect(untilOf("daily", "2026-08-04T08:00:00Z")).toBe(
      "2026-08-04T00:00:00.000Z"
    );
  });
});

describe("cadenceWindow: weekly", () => {
  test("is weekWindow, unchanged", () => {
    for (const at of [
      "2026-08-03T08:00:00Z",
      "2026-08-06T12:00:00Z",
      "2026-08-09T23:00:00Z",
      "2027-01-01T06:00:00Z",
    ]) {
      const now = Date.parse(at);
      expect(cadenceWindow("weekly", now)).toEqual(weekWindow(now));
    }
  });
});

describe("cadenceWindow: biweekly", () => {
  test("a fortnight-boundary Monday keys itself", () => {
    const w = cadenceWindow("biweekly", MON)!;
    expect(iso(w.until)).toBe("2026-08-03T00:00:00.000Z");
    expect(iso(w.since)).toBe("2026-07-20T00:00:00.000Z");
    expect(w.until.getTime() - w.since.getTime()).toBe(14 * DAY);
  });

  // The whole reason the parity is absolute rather than counted from
  // some start date: fourteen days of dispatches, on two different
  // schedules, all have to agree on one ledger key.
  test("every run across the fortnight computes one key", () => {
    const keys = [
      "2026-08-03T08:00:00Z", // Monday, digest dispatch
      "2026-08-04T09:00:00Z", // Tuesday recovery
      "2026-08-09T16:00:00Z", // Sunday, story dispatch
      "2026-08-10T08:00:00Z", // the off-parity Monday, mid-fortnight
      "2026-08-14T12:00:00Z",
      "2026-08-16T23:59:00Z", // last moment of the fortnight
    ].map((at) => untilOf("biweekly", at));
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBe("2026-08-03T00:00:00.000Z");
  });

  test("the next fortnight starts two weeks later, not one", () => {
    expect(untilOf("biweekly", "2026-08-17T08:00:00Z")).toBe(
      "2026-08-17T00:00:00.000Z"
    );
  });

  test("holds across a year boundary", () => {
    // 2027-01-01 is a Friday in the week of Monday 2026-12-28, which is
    // an odd week — so the fortnight that has completed ended 12-21.
    expect(untilOf("biweekly", "2027-01-01T06:00:00Z")).toBe(
      "2026-12-21T00:00:00.000Z"
    );
    expect(weekIndex(new Date("2026-08-03T00:00:00Z"))).toBe(2952);
  });

  test("consecutive periods are contiguous", () => {
    const a = cadenceWindow("biweekly", Date.parse("2026-08-03T08:00:00Z"))!;
    const b = cadenceWindow("biweekly", Date.parse("2026-08-17T08:00:00Z"))!;
    expect(iso(b.since)).toBe(iso(a.until));
  });
});

describe("cadenceWindow: monthly", () => {
  test("a month whose 1st is itself a Monday", () => {
    // 2026-06-01 is a Monday, so June's period opens on the 1st.
    const w = cadenceWindow("monthly", Date.parse("2026-06-15T08:00:00Z"))!;
    expect(iso(w.until)).toBe("2026-06-01T00:00:00.000Z");
    expect(iso(w.since)).toBe("2026-05-04T00:00:00.000Z"); // 2026-05-01 is a Friday
    expect(w.until.getTime() - w.since.getTime()).toBe(28 * DAY);
  });

  test("a 35-day period", () => {
    // 2026-07-01 is a Wednesday, so July's first Monday is the 6th.
    const w = cadenceWindow("monthly", Date.parse("2026-07-20T08:00:00Z"))!;
    expect(iso(w.until)).toBe("2026-07-06T00:00:00.000Z");
    expect(iso(w.since)).toBe("2026-06-01T00:00:00.000Z");
    expect(w.until.getTime() - w.since.getTime()).toBe(35 * DAY);
  });

  test("the days before a month's first Monday still belong to the previous period", () => {
    // 2026-08-01 is a Saturday; August's first Monday is the 3rd, so a
    // run on the 1st or 2nd must not claim August as complete.
    expect(untilOf("monthly", "2026-08-01T08:00:00Z")).toBe(
      "2026-07-06T00:00:00.000Z"
    );
    expect(untilOf("monthly", "2026-08-03T00:00:00Z")).toBe(
      "2026-08-03T00:00:00.000Z"
    );
  });

  test("every run within one period computes one key", () => {
    const keys = [
      "2026-08-03T08:00:00Z",
      "2026-08-09T16:00:00Z",
      "2026-08-31T23:00:00Z",
      "2026-09-06T12:00:00Z", // September's first Monday is the 7th
    ].map((at) => untilOf("monthly", at));
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBe("2026-08-03T00:00:00.000Z");
  });

  test("periods are contiguous across a year boundary", () => {
    // 2027-01-01 is a Friday, so January's period opens on the 4th and a
    // New Year's Day run is still covering December.
    expect(untilOf("monthly", "2027-01-01T06:00:00Z")).toBe(
      "2026-12-07T00:00:00.000Z"
    );
    const jan = cadenceWindow("monthly", Date.parse("2027-01-10T06:00:00Z"))!;
    expect(iso(jan.until)).toBe("2027-01-04T00:00:00.000Z");
    expect(iso(jan.since)).toBe("2026-12-07T00:00:00.000Z");
  });
});

// The digest fires at 08:00 on a Monday and the story at 16:00 on the
// Sunday before it. Those are different days; they must not be different
// periods, or a tree that switches cadence gets a mailing twice.
describe("dispatch-day invariance", () => {
  test("Sunday 16:00 and the next Monday 08:00 agree for every cadence", () => {
    for (const freq of ["weekly", "biweekly", "monthly"] as const) {
      expect(untilOf(freq, "2026-08-09T16:00:00Z")).toBe(
        untilOf(freq, "2026-08-03T08:00:00Z")
      );
    }
  });
});

describe("settingsFromRow", () => {
  test("no row is the defaults", () => {
    expect(settingsFromRow(null)).toEqual(TREE_EMAIL_DEFAULTS);
  });

  test("reads a well-formed row", () => {
    expect(
      settingsFromRow({
        digest_frequency: "daily",
        story_frequency: "monthly",
        digest_roles: ["editor", "owner"],
        story_roles: ["viewer"],
      })
    ).toEqual({
      digestFrequency: "daily",
      storyFrequency: "monthly",
      // Normalised into TREE_ROLES order, not the order stored.
      digestRoles: ["owner", "editor"],
      storyRoles: ["viewer"],
    });
  });

  test("falls back per field, not all-or-nothing", () => {
    const s = settingsFromRow({
      digest_frequency: "biweekly",
      // 'daily' is not a story cadence, so this one field falls back.
      story_frequency: "daily",
      digest_roles: ["nonsense"],
      story_roles: null,
    });
    expect(s.digestFrequency).toBe("biweekly");
    expect(s.storyFrequency).toBe("weekly");
    // Unreadable audiences mail everyone rather than nobody: silently
    // addressing nobody looks identical to a mailing that is switched on.
    expect(s.digestRoles).toEqual(["owner", "admin", "editor", "viewer"]);
    expect(s.storyRoles).toEqual(["owner", "admin", "editor", "viewer"]);
  });

  test("normalizeRoles drops unknowns and duplicates", () => {
    expect(normalizeRoles(["viewer", "viewer", "root", "admin"])).toEqual([
      "admin",
      "viewer",
    ]);
    expect(normalizeRoles("owner")).toEqual([]);
  });
});
