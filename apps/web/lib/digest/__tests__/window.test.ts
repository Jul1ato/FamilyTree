import { describe, test, expect } from "vitest";
import { weekWindow } from "../window";
import { cronSecretOk } from "../cron-auth";

const iso = (d: Date) => d.toISOString();

// 2026-08-03 is a Monday.
const MON = Date.parse("2026-08-03T08:00:00Z");

describe("weekWindow", () => {
  test("a Monday run covers the previous Monday-to-Monday", () => {
    const w = weekWindow(MON);
    expect(iso(w.until)).toBe("2026-08-03T00:00:00.000Z");
    expect(iso(w.since)).toBe("2026-07-27T00:00:00.000Z");
  });

  test("is half-open, exactly seven days wide", () => {
    const w = weekWindow(MON);
    expect(w.until.getTime() - w.since.getTime()).toBe(7 * 86_400_000);
  });

  // The whole point: digest_runs is keyed on (tree_id, period_end), so a
  // recovery dispatch has to land on the same key as the failed run it is
  // retrying — otherwise it mails a second digest over the same week.
  test("every run from Monday to the following Sunday computes one key", () => {
    const days = [
      "2026-08-03T08:00:00Z", // Monday, on schedule
      "2026-08-03T23:59:59Z", // Monday, very late
      "2026-08-04T09:00:00Z", // Tuesday recovery dispatch
      "2026-08-06T12:00:00Z", // Thursday
      "2026-08-09T23:00:00Z", // Sunday, last moment
    ].map((d) => iso(weekWindow(Date.parse(d)).until));
    expect(new Set(days).size).toBe(1);
    expect(days[0]).toBe("2026-08-03T00:00:00.000Z");
  });

  test("the next Monday starts a new week", () => {
    expect(iso(weekWindow(Date.parse("2026-08-10T08:00:00Z")).until)).toBe(
      "2026-08-10T00:00:00.000Z"
    );
  });

  test("a Sunday sits with the week that began on Monday, not the next one", () => {
    // getUTCDay() is 0 on Sunday, which is the off-by-one this guards.
    expect(iso(weekWindow(Date.parse("2026-08-09T08:00:00Z")).until)).toBe(
      "2026-08-03T00:00:00.000Z"
    );
  });

  test("holds across a month and a year boundary", () => {
    // 2027-01-01 is a Friday; its week began Monday 2026-12-28.
    expect(iso(weekWindow(Date.parse("2027-01-01T06:00:00Z")).until)).toBe(
      "2026-12-28T00:00:00.000Z"
    );
  });
});

describe("cronSecretOk", () => {
  const SECRET = "0123456789abcdef0123456789abcdef";

  test("accepts the Bearer form the workflow sends", () => {
    expect(cronSecretOk(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  // RFC 7235 §2.1 — auth schemes are case-insensitive.
  test("accepts any casing of the scheme", () => {
    expect(cronSecretOk(`bearer ${SECRET}`, SECRET)).toBe(true);
    expect(cronSecretOk(`BEARER ${SECRET}`, SECRET)).toBe(true);
  });

  test("accepts a bare secret with no scheme", () => {
    expect(cronSecretOk(SECRET, SECRET)).toBe(true);
  });

  // A secret pasted into a secrets UI with a trailing newline should not
  // lock the operator out of their own cron.
  test("tolerates surrounding whitespace on both sides", () => {
    expect(cronSecretOk(`  Bearer ${SECRET}  `, `${SECRET}\n`)).toBe(true);
  });

  test("rejects a missing, empty or wrong header", () => {
    expect(cronSecretOk(null, SECRET)).toBe(false);
    expect(cronSecretOk("", SECRET)).toBe(false);
    expect(cronSecretOk("Bearer ", SECRET)).toBe(false);
    expect(cronSecretOk("Bearer wrong", SECRET)).toBe(false);
  });

  test("rejects a prefix or an extension of the secret", () => {
    expect(cronSecretOk(`Bearer ${SECRET.slice(0, -1)}`, SECRET)).toBe(false);
    expect(cronSecretOk(`Bearer ${SECRET}x`, SECRET)).toBe(false);
  });

  // An unset secret must never turn into "everything matches".
  test("an empty expected secret rejects everything", () => {
    expect(cronSecretOk("Bearer ", "")).toBe(false);
    expect(cronSecretOk("", "")).toBe(false);
    expect(cronSecretOk("Bearer anything", "   ")).toBe(false);
  });
});
