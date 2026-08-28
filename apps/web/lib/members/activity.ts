// The shape of a member's contribution grid.
//
// Pure date arithmetic, no React and no network, because this is the
// part with edge cases worth pinning down: a tree three weeks old, a
// member who joined yesterday, a day that a daylight-saving change makes
// 23 or 25 hours long.
//
// WHY THE WINDOW IS ADAPTIVE. GitHub draws a fixed 52 weeks because a
// busy repository fills them. This tree's whole history is a few hundred
// changes over a handful of active days, and a fixed year of squares
// would render ~95% empty — which reads as a broken feature rather than
// a quiet one. So the grid spans the life of the thing being measured:
// from whichever is later of "the tree existed" and "this member joined"
// up to today, floored so it never collapses into a stub and capped at
// the GitHub year it grows into.

/** Below this the grid stops looking like a grid. */
const MIN_WEEKS = 12;
/** Where an active tree eventually lands — GitHub's own window. */
const MAX_WEEKS = 53;

const DAY_MS = 86_400_000;

export interface ActivityDay {
  /** `YYYY-MM-DD` in the reader's timezone, as bucketed by the RPC. */
  day: string;
  count: number;
}

export interface GridCell {
  /** `YYYY-MM-DD`, or null for a padding cell before the window starts. */
  day: string | null;
  count: number;
  /** 0 = nothing, 1-4 = increasing shades. */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ContributionGrid {
  /** Columns of 7 cells, Monday-first, oldest week first. */
  weeks: GridCell[][];
  from: string;
  to: string;
  total: number;
  activeDays: number;
  /** The busiest single day, for the legend's upper bound. */
  busiest: number;
}

/** `YYYY-MM-DD` for a Date, read in whatever the Date's own zone is. */
export function dayKey(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

/** Monday=0 … Sunday=6. The week starts on Monday here: this is a Dutch
 *  family app, and every Dutch calendar does. */
function mondayIndex(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/**
 * How far back the grid should reach.
 *
 * @param treeCreated when the tree itself came into existence
 * @param memberSince when this member joined it — a member who arrived
 *   last week gets a grid about their time here, not about the tree's
 * @param now injected so the tests aren't clock-dependent
 */
export function windowStart(
  treeCreated: string | null,
  memberSince: string | null,
  now: Date
): Date {
  const candidates = [treeCreated, memberSince]
    .filter((v): v is string => !!v)
    .map((v) => new Date(v).getTime())
    .filter((v) => Number.isFinite(v));

  // Latest of the two: the grid covers the shorter, more honest span.
  const anchor = candidates.length > 0 ? Math.max(...candidates) : now.getTime();

  const weeksBack = Math.min(
    MAX_WEEKS,
    Math.max(MIN_WEEKS, Math.ceil((now.getTime() - anchor) / (7 * DAY_MS)))
  );

  // Align to THIS week's Monday first, then step back whole weeks from
  // it. Doing it the other way round — going back N weeks and then
  // reaching for the nearest Monday — can add up to six more days and
  // overshoot the cap, which is exactly what it did.
  const start = new Date(now.getTime());
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - mondayIndex(start) - (weeksBack - 1) * 7);
  return start;
}

/**
 * Four shades plus empty, scaled to the member's own busiest day rather
 * than a fixed threshold — one person's heavy day is another's quiet
 * one, and a grid where every non-empty square is the darkest shade
 * carries no information at all.
 *
 * The scale is LOGARITHMIC, which matters here more than it sounds.
 * Genealogy work arrives in bursts: this tree's real history has days of
 * 1, 3 and 5 changes and then a single day of 138, because a batch merge
 * of duplicate people counts every row it touches. Against a linear
 * ratio to the maximum, every ordinary working day collapses into the
 * palest shade and the grid says only "one big day happened" — which is
 * the least interesting thing about it. On a log scale those days
 * separate into distinct shades and the grid shows the working rhythm it
 * is supposed to show.
 */
export function levelFor(count: number, busiest: number): GridCell["level"] {
  if (count <= 0) return 0;
  if (busiest <= 1) return 1;
  const ratio = Math.log(count + 1) / Math.log(busiest + 1);
  const level = Math.ceil(ratio * 4);
  return Math.min(4, Math.max(1, level)) as GridCell["level"];
}

export function buildGrid(
  days: readonly ActivityDay[],
  treeCreated: string | null,
  memberSince: string | null,
  now: Date
): ContributionGrid {
  const counts = new Map<string, number>();
  for (const d of days) {
    // The RPC already grouped by day; summing defends against a caller
    // that hands us the same day twice rather than trusting it.
    counts.set(d.day, (counts.get(d.day) ?? 0) + d.count);
  }

  const start = windowStart(treeCreated, memberSince, now);
  const end = new Date(now.getTime());
  end.setHours(0, 0, 0, 0);

  let busiest = 0;
  for (const n of counts.values()) if (n > busiest) busiest = n;

  const weeks: GridCell[][] = [];
  let current: GridCell[] = [];
  // Walk by calendar date, not by adding 24h: a DST change makes one day
  // 23 hours long, and stepping in milliseconds would skip or repeat it.
  const cursor = new Date(start.getTime());

  while (cursor.getTime() <= end.getTime()) {
    const key = dayKey(cursor);
    const count = counts.get(key) ?? 0;
    current.push({ day: key, count, level: levelFor(count, busiest) });
    if (current.length === 7) {
      weeks.push(current);
      current = [];
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  // The final partial week: pad to 7 so the column renders full height,
  // with nulls the UI draws as blanks rather than as zero-activity days.
  if (current.length > 0) {
    while (current.length < 7) current.push({ day: null, count: 0, level: 0 });
    weeks.push(current);
  }

  let total = 0;
  let activeDays = 0;
  for (const week of weeks) {
    for (const cell of week) {
      if (cell.day === null) continue;
      total += cell.count;
      if (cell.count > 0) activeDays++;
    }
  }

  return {
    weeks,
    from: dayKey(start),
    to: dayKey(end),
    total,
    activeDays,
    busiest,
  };
}

/** Month labels for the columns, emitted only where the month changes so
 *  the axis doesn't repeat "Aug" eight times. */
export function monthLabels(
  weeks: readonly GridCell[][],
  locale: string
): Array<{ index: number; label: string }> {
  const out: Array<{ index: number; label: string }> = [];
  let lastMonth = -1;
  weeks.forEach((week, index) => {
    const first = week.find((c) => c.day !== null);
    if (!first?.day) return;
    // Midday UTC so the label can't slip to the previous month for a
    // reader west of UTC — same guard dayHeading uses.
    const d = new Date(`${first.day}T12:00:00Z`);
    const month = d.getUTCMonth();
    if (month === lastMonth) return;
    lastMonth = month;
    out.push({
      index,
      label: d.toLocaleDateString(locale, { month: "short", timeZone: "UTC" }),
    });
  });
  return out;
}
