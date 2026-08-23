// Filter state for the History feed — one definition shared by the RSC
// page (parses the URL), the toolbar (renders the controls and writes
// the URL), and the load-more server action (re-validates before it
// ever reaches the database).
//
// The mapping from a UI category to the entity_type values it stands
// for lives here rather than in SQL: `list_tree_changes` (0073) takes
// raw entity_type values in `p_kinds`, and keeping the human-facing
// grouping in TypeScript means a new category is one array literal, not
// a migration.

import type { ChangeRow } from "./types";

export const CHANGE_CATEGORIES = [
  "persons",
  "relations",
  "photos",
  "finds",
  "medical",
  "imports",
] as const;

export type ChangeCategory = (typeof CHANGE_CATEGORIES)[number];

/**
 * A life event is a fact about a person, not its own kind of thing to a
 * reader filtering the feed — it stays folded into "Personen" rather
 * than earning a separate chip nobody would think to click.
 */
export const CATEGORY_ENTITY_TYPES: Record<
  ChangeCategory,
  readonly ChangeRow["entity_type"][]
> = {
  persons: ["person", "life_event"],
  relations: ["relation"],
  photos: ["photo"],
  finds: ["record_hint"],
  medical: ["medical_condition", "medical_document"],
  imports: ["tree"],
};

export function entityKindsFor(category: ChangeCategory | null): string[] | null {
  if (!category) return null;
  return [...CATEGORY_ENTITY_TYPES[category]];
}

export const RANGE_PRESETS = ["24h", "7d", "30d", "1y"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

const RANGE_MS: Record<RangePreset, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "1y": 365 * 24 * 60 * 60 * 1000,
};

/**
 * Rolling window, not a calendar day. The server doesn't know the
 * reader's timezone (locale is a cookie; the clock isn't), so "today"
 * would be a guess — "last 24 hours" needs no guess and is the standard
 * unit in every audit UI this one is trying to read like.
 */
export function rangeSince(range: RangePreset, now: Date): string {
  return new Date(now.getTime() - RANGE_MS[range]).toISOString();
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A term shorter than this earns nothing back from ILIKE anyway. */
const Q_MAX_LEN = 100;

function isCategory(v: string): v is ChangeCategory {
  return (CHANGE_CATEGORIES as readonly string[]).includes(v);
}

function isRangePreset(v: string): v is RangePreset {
  return (RANGE_PRESETS as readonly string[]).includes(v);
}

/** The full filter state as it lives in the URL. */
export interface ChangesFilter {
  person: string | null;
  actor: string | null;
  category: ChangeCategory | null;
  range: RangePreset | null;
  q: string | null;
}

export const EMPTY_FILTER: ChangesFilter = {
  person: null,
  actor: null,
  category: null,
  range: null,
  q: null,
};

/**
 * What the load-more action actually needs: `range` has already been
 * resolved to a fixed instant by the page (see rangeSince) and travels
 * as `since` from here on, so a click three pages deep never picks up a
 * later "now" than page one did.
 */
export interface ResolvedChangesFilter {
  person: string | null;
  actor: string | null;
  category: ChangeCategory | null;
  q: string | null;
  since: string | null;
}

/**
 * Query params are attacker-shaped, and Next hands back `string[]` for a
 * repeated key — same doctrine the page already used for `?person=`
 * before this file existed.
 */
function firstParam(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Parse the URL's filter params for the initial render. Anything
 * malformed is treated as absent rather than surfaced as an error — a
 * hand-edited URL should fall back to the unfiltered feed, not a red
 * box.
 */
export function parseChangesSearchParams(
  sp: Record<string, string | string[] | undefined>
): ChangesFilter {
  const person = firstParam(sp.person);
  const actor = firstParam(sp.actor);
  const category = firstParam(sp.category);
  const range = firstParam(sp.range);
  const q = firstParam(sp.q)?.trim().slice(0, Q_MAX_LEN);

  return {
    person: person && UUID_RE.test(person) ? person : null,
    actor: actor && UUID_RE.test(actor) ? actor : null,
    category: category && isCategory(category) ? category : null,
    range: range && isRangePreset(range) ? range : null,
    q: q ? q : null,
  };
}

/**
 * Re-validate a filter the client claims to be using, for the load-more
 * server action. Unlike `parseChangesSearchParams` this REJECTS a
 * malformed field rather than silently dropping it — a server action is
 * a boundary the browser's own JavaScript doesn't have to have gone
 * through, and a load-more request built from a filter the page never
 * actually held should fail loudly rather than quietly widen the query.
 */
export function validateResolvedFilter(input: {
  person: unknown;
  actor: unknown;
  category: unknown;
  q: unknown;
  since: unknown;
}): ResolvedChangesFilter | null {
  const person = input.person;
  if (person !== null && (typeof person !== "string" || !UUID_RE.test(person))) {
    return null;
  }
  const actor = input.actor;
  if (actor !== null && (typeof actor !== "string" || !UUID_RE.test(actor))) {
    return null;
  }
  const category = input.category;
  if (category !== null && (typeof category !== "string" || !isCategory(category))) {
    return null;
  }
  const since = input.since;
  if (since !== null && (typeof since !== "string" || Number.isNaN(Date.parse(since)))) {
    return null;
  }
  const q = input.q;
  if (q !== null && typeof q !== "string") return null;
  const qTrimmed = typeof q === "string" ? q.trim().slice(0, Q_MAX_LEN) : null;

  return {
    person: person as string | null,
    actor: actor as string | null,
    category: category as ChangeCategory | null,
    since: since as string | null,
    q: qTrimmed ? qTrimmed : null,
  };
}

/**
 * Identity for the feed's remount key (`key={filterKey(filter)}` in
 * page.tsx). Every dimension has to be in here — leaving one out means
 * `reconcileRefresh` merges rows from two different filter states the
 * first time a revert triggers `router.refresh()` under a filter the
 * key doesn't distinguish.
 */
export function filterKey(f: ChangesFilter): string {
  return [f.person ?? "", f.actor ?? "", f.category ?? "", f.range ?? "", f.q ?? ""].join(
    "|"
  );
}

/** True when anything besides the person filter is narrowing the feed. */
export function isFilterActive(f: ChangesFilter): boolean {
  return Boolean(f.actor || f.category || f.range || f.q);
}

export function filterToSearchParams(f: ChangesFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (f.person) params.set("person", f.person);
  if (f.actor) params.set("actor", f.actor);
  if (f.category) params.set("category", f.category);
  if (f.range) params.set("range", f.range);
  if (f.q) params.set("q", f.q);
  return params;
}
