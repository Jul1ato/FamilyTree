// Visit trail — the breadcrumb behind the tree viewer's "Back to …"
// control. A plain list of person ids, oldest first, with the person
// currently in view last.
//
// Lives outside the viewer component so the one piece of real logic here
// (what happens when you revisit someone you've already seen) is
// testable without mounting a canvas.

// How many people the trail remembers. Twelve fills the dropdown without
// turning it into a scrollable log; older steps fall off the front. The
// browser's own back button still reaches further.
export const TRAIL_MAX = 12;

/** Native history changes can leave Next's cached page props at an older focal.
 * Only accept a person route within this exact tree/share, never another page's
 * trailing UUID (for example a source detail or another tree). */
export function focusFromTreePath(pathname: string, basePath: string, fallbackId: string): string {
  if (!pathname.startsWith(`${basePath}/`)) return fallbackId;
  const personId = pathname.slice(basePath.length + 1).replace(/\/$/, "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(personId)
    ? personId.toLowerCase()
    : fallbackId;
}

/**
 * Append a newly-focused person to the visit trail.
 *
 * Revisiting someone already on the trail truncates back to them rather
 * than appending a duplicate — walking A → B → C and then clicking A
 * again leaves [A], the same place two back-clicks would have put you.
 * That keeps the trail a genuine path (no repeats, no ping-pong between
 * two people) and bounds it without any pruning heuristic.
 */
export function appendToTrail(
  trail: readonly string[],
  personId: string
): string[] {
  const seen = trail.indexOf(personId);
  if (seen >= 0) return trail.slice(0, seen + 1);
  return [...trail, personId].slice(-TRAIL_MAX);
}

/**
 * Read a trail back out of a history entry's state. Entries Next.js
 * wrote itself (the initial page load) carry no trail, and anything
 * older or hand-crafted can hold arbitrary JSON — both fall back to a
 * fresh trail at `fallbackId`.
 */
export function trailFromHistoryState(
  state: unknown,
  fallbackId: string
): string[] {
  const stored = (state as { ftTrail?: unknown } | null | undefined)?.ftTrail;
  if (Array.isArray(stored) && stored.every((v) => typeof v === "string")) {
    return stored as string[];
  }
  return [fallbackId];
}
