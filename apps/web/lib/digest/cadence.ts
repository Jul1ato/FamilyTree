// The reporting window for any cadence — and therefore half the
// idempotency key, for all five of them.
//
// weekWindow (window.ts) answers "which week just ended". This answers
// the same question for a tree that asked for something other than a
// week, and it obeys the same law, which is the only law that matters
// here: EVERY RUN INSIDE ONE PERIOD MUST COMPUTE THE SAME `until`.
//
// That law is what lets the crons have no notion of a send day. There is
// no "is today Monday" check anywhere; a dispatch computes the most
// recent COMPLETED period and asks the ledger whether that period's row
// already exists. Which makes the daily digest dispatch idempotent, a
// re-fired workflow a retry rather than a second email, and a tree that
// was skipped for out_of_time on Monday something the Tuesday run picks
// up whole.
//
// So every boundary is a calendar boundary, never "now minus N days":
//
//   daily     UTC midnights
//   weekly    Mondays 00:00 UTC (delegated to weekWindow)
//   biweekly  every second Monday, by absolute week parity
//   monthly   the first Monday of each calendar month
//
// Non-daily periods all end on a Monday on purpose. It keeps the four
// cadences aligned with each other, so a tree that switches from weekly
// to monthly mostly finds its already-sent periods already keyed.

import { weekWindow, type DigestWindow } from "./window";

const DAY_MS = 86_400_000;

/** Cadences the change digest offers. */
export type DigestFrequency = "off" | "daily" | "weekly" | "biweekly" | "monthly";

/**
 * Cadences the AI story offers — the digest's list minus `daily`. One
 * story is one model call per tree per locale, and a family runs out of
 * ancestors worth a whole letter long before it runs out of days.
 */
export type StoryFrequency = "off" | "weekly" | "biweekly" | "monthly";

export type { DigestWindow };

/** UTC midnight at the start of the day containing `now`. */
function startOfUtcDay(now: number): Date {
  return new Date(Math.floor(now / DAY_MS) * DAY_MS);
}

/**
 * Weeks since Monday 1970-01-05, the first Monday of the epoch. Used
 * only for its parity: it is what makes "every second Monday" an
 * absolute property of a date rather than a count from whenever the
 * feature was switched on. Two dispatches a fortnight apart therefore
 * agree about which Mondays are period boundaries without consulting
 * any state.
 */
export function weekIndex(monday: Date): number {
  return Math.floor((monday.getTime() / DAY_MS - 4) / 7);
}

/** First Monday of the given UTC month. `month` is 0-based. */
function firstMondayOfMonth(year: number, month: number): Date {
  const first = new Date(Date.UTC(year, month, 1));
  // getUTCDay() is 0 on Sunday. (8 - dow) % 7 is 0 when the 1st is
  // already a Monday and otherwise the days forward to the next one.
  const shift = (8 - first.getUTCDay()) % 7;
  return new Date(first.getTime() + shift * DAY_MS);
}

/**
 * The most recent COMPLETED period for this cadence, half-open
 * [since, until). `null` for `off` — there is no period, so there is
 * nothing to look up and nothing to send.
 *
 * `until` is the value that goes into digest_runs.period_end /
 * story_runs.period_end, so changing any of the arithmetic below
 * changes what counts as "already sent".
 */
export function cadenceWindow(
  frequency: DigestFrequency,
  now: number
): DigestWindow | null {
  if (frequency === "off") return null;

  if (frequency === "daily") {
    const until = startOfUtcDay(now);
    return { since: new Date(until.getTime() - DAY_MS), until };
  }

  if (frequency === "weekly") return weekWindow(now);

  if (frequency === "biweekly") {
    // The most recent Monday, backed up one week when it falls in the
    // middle of a fortnight rather than at its end.
    const { until: monday } = weekWindow(now);
    const until =
      weekIndex(monday) % 2 === 0
        ? monday
        : new Date(monday.getTime() - 7 * DAY_MS);
    return { since: new Date(until.getTime() - 14 * DAY_MS), until };
  }

  // monthly. Periods run first-Monday to first-Monday, so they are 28 or
  // 35 days long and always contiguous: one period's `since` is the
  // previous period's `until`, with no day belonging to both or neither.
  const today = startOfUtcDay(now);
  let year = today.getUTCFullYear();
  let month = today.getUTCMonth();
  let until = firstMondayOfMonth(year, month);
  if (until.getTime() > today.getTime()) {
    // We are in the first days of a month, before its first Monday —
    // that period is still running. Step back to the previous one.
    month -= 1;
    if (month < 0) {
      month = 11;
      year -= 1;
    }
    until = firstMondayOfMonth(year, month);
  }
  let prevYear = until.getUTCFullYear();
  let prevMonth = until.getUTCMonth() - 1;
  if (prevMonth < 0) {
    prevMonth = 11;
    prevYear -= 1;
  }
  return { since: firstMondayOfMonth(prevYear, prevMonth), until };
}
