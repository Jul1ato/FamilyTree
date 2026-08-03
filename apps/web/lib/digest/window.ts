// The reporting window, and therefore half the idempotency key.
//
// Lives outside the route because getting it wrong is the difference
// between a retry and a second digest landing in everyone's inbox, and a
// Next route file can only export handlers — nothing importable to test.

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;

export interface DigestWindow {
  since: Date;
  until: Date;
}

/**
 * Last week: Monday 00:00 UTC to Monday 00:00 UTC, half-open.
 *
 * Anchored to the calendar week rather than to "now minus seven days".
 * `period_end` is half of digest_runs' unique key, so a window that
 * moved with the clock would give Tuesday's recovery dispatch a
 * different key from Monday's failed run — and mail everyone a second
 * digest covering six of the same seven days. Anchoring means every run
 * between one Monday and the next computes the identical window, so a
 * re-dispatch is a retry, which is what an operator staring at a red run
 * expects it to be.
 *
 * GitHub's scheduler is also only approximately punctual; a run that
 * fires hours late still lands on the same Monday.
 */
export function weekWindow(now: number): DigestWindow {
  const today = new Date(Math.floor(now / DAY_MS) * DAY_MS);
  // getUTCDay() is 0 on Sunday; shift so Monday is 0.
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  const until = new Date(today.getTime() - sinceMonday * DAY_MS);
  return { since: new Date(until.getTime() - WINDOW_DAYS * DAY_MS), until };
}
