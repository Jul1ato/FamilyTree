// Pure display logic for Vondsten finds — confidence buckets, per-person
// grouping, and cross-person duplicate detection. No network, no React:
// shared by the server-side list query (hints-query.ts) and the client
// panels that render it (FindsPanel, FindsSection), and unit-tested the
// same way lib/records/hints.ts's own scoring is.
//
// Buckets mirror hints.ts's arithmetic (base 40, +25/+10/+5 source tier,
// +20 place, floodGuard caps an uncorroborated flooded hit at 25): a
// score below 40 is unreachable except through that cap, so "possible"
// starts exactly at the bare 40-point floor and "weak" is exactly the
// flooded, place-uncorroborated band.

import type { HintSummary } from "./hints";

// How much "why this may fit" work one request may carry. The explain
// route enforces these; FindsPanel batches to exactly the same shape.
// They MUST move together: the route silently slices off the overflow
// and still answers ok, so a client that batched to a bigger number
// would mark those hints as asked-for and never show a word for them.
//
// Sized so an ordinary inbox is one round trip rather than five. The
// groups within a request run concurrently server-side, so the ceiling
// is about model spend per request, not about latency.
export const HINT_EXPLAIN_MAX_GROUPS = 8;
export const HINT_EXPLAIN_MAX_IDS = 48;

export type HintConfidence = "strong" | "good" | "possible" | "weak";

export function confidenceBucket(score: number): HintConfidence {
  if (score >= 85) return "strong";
  if (score >= 60) return "good";
  if (score >= 40) return "possible";
  return "weak";
}

export interface HintListItem {
  facts?: import("./facts").FactAssessment[];
  id: string;
  personId: string;
  personName: string;
  score: number;
  summary: HintSummary;
  url: string;
  foundAt: string;
  /** `${provider}:${external_id}` — the record's identity, for duplicate
   *  detection across persons. Not itself a citation key. */
  externalId: string;
  /** Other tree persons this same archive record also matched, by name.
   *  Empty for the common case of one record, one person. */
  alsoFor: string[];
  /** AI-written "why this may fit", generated lazily on first view and
   *  stored on the row (migration 0074). Null until a viewer has seen
   *  this hint at least once — FindsPanel requests it, never this
   *  query. Display-only: never an input to score or status. */
  explanation: string | null;
  /** Which language `explanation` is actually written in. Carried to the
   *  client so a reader in one language is never shown a cached
   *  explanation written in the other — FindsPanel treats a mismatch
   *  exactly like a missing explanation and asks for a fresh one. */
  explanationLocale: string | null;
}

/**
 * Is a stored explanation usable for a reader in `locale`?
 *
 * One rule, two callers — the explain route (deciding whether to serve
 * the cached text or spend a model call regenerating it) and FindsPanel
 * (deciding whether to ask for one at all). They have to agree: if the
 * client thinks English prose is fine for a Dutch reader it never asks,
 * and the route's own check never gets a chance to run.
 *
 * A row explained before the language was recorded (locale null) counts
 * as unusable, so it is rewritten once and then settles.
 */
export function explanationUsableIn(
  explanation: string | null | undefined,
  explanationLocale: string | null | undefined,
  locale: string
): boolean {
  return !!explanation && explanationLocale === locale;
}

export interface PersonHintGroup {
  personId: string;
  personName: string;
  birthYear: number | null;
  /** Possible/good/strong finds, sorted score desc. */
  rows: HintListItem[];
  /** Weak (flood-capped, common-name) finds — collapsed by default in the UI. */
  weakRows: HintListItem[];
}

/**
 * The DB's unique key is (person_id, provider, external_id): the *same*
 * archive record legitimately gets one row per tree person it matches.
 * That is most often two same-named persons left over from an import,
 * and it is what actually produced the "duplicate" rows this exists to
 * explain — flagging it, rather than hiding it, is what lets a reviewer
 * resolve the real duplicate instead of just the visual one.
 */
export function annotateDuplicates(
  hints: Array<Omit<HintListItem, "alsoFor">>
): HintListItem[] {
  const namesByRecord = new Map<string, Set<string>>();
  for (const h of hints) {
    if (!namesByRecord.has(h.externalId)) namesByRecord.set(h.externalId, new Set());
    namesByRecord.get(h.externalId)!.add(h.personName);
  }
  return hints.map((h) => {
    const names = namesByRecord.get(h.externalId);
    const alsoFor = names ? [...names].filter((n) => n !== h.personName) : [];
    return { ...h, alsoFor };
  });
}

function compareHints(a: HintListItem, b: HintListItem): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.foundAt !== b.foundAt) return b.foundAt.localeCompare(a.foundAt);
  return a.id.localeCompare(b.id);
}

/**
 * Groups the tree-wide inbox by person. The flat list read as duplicates
 * mainly because every row rendered identically regardless of person or
 * record; grouping keeps one person's finds visibly together while the
 * row itself (sourcetype, archive, confidence) carries the rest of the
 * fix.
 */
export function groupHintsByPerson(hints: HintListItem[]): PersonHintGroup[] {
  const byPerson = new Map<string, HintListItem[]>();
  for (const h of hints) {
    if (!byPerson.has(h.personId)) byPerson.set(h.personId, []);
    byPerson.get(h.personId)!.push(h);
  }

  const groups: PersonHintGroup[] = [];
  for (const [personId, rows] of byPerson) {
    const sorted = [...rows].sort(compareHints);
    groups.push({
      personId,
      personName: rows[0].personName,
      birthYear: rows[0].summary.birth_year || null,
      rows: sorted.filter((h) => confidenceBucket(h.score) !== "weak"),
      weakRows: sorted.filter((h) => confidenceBucket(h.score) === "weak"),
    });
  }

  const maxScore = (g: PersonHintGroup) =>
    Math.max(0, ...g.rows.map((r) => r.score), ...g.weakRows.map((r) => r.score));

  return groups.sort((a, b) => {
    const diff = maxScore(b) - maxScore(a);
    if (diff !== 0) return diff;
    const nameDiff = a.personName.localeCompare(b.personName);
    if (nameDiff !== 0) return nameDiff;
    return a.personId.localeCompare(b.personId);
  });
}

// ─── "Previously decided" ────────────────────────────────────────────
//
// Round 2 of the finds redesign: Review used to leave no trace anywhere
// a reviewer could find it again. This is the display shape for that
// trace — what listDecidedHints (hints-query.ts) reads and DecidedFinds
// renders. The mapper is pure on purpose, same reasoning as
// annotateDuplicates above: the query layer does the two round trips
// (the hint read, the service-role decider-name read) and hands this
// function already-resolved values to shape.

export type DecidedHintStatus = "accepted" | "dismissed";

export interface DecidedHintItem {
  id: string;
  personId: string;
  personName: string;
  score: number;
  summary: HintSummary;
  url: string;
  status: DecidedHintStatus;
  decidedAt: string;
  /** Null when the decider's account is gone or has no display name —
   *  the caller falls back to a generic "a member" label, same as
   *  changes/sentence.ts's actorName does for change_log rows. */
  decidedByName: string | null;
  decidedByMe: boolean;
  /** Same field as HintListItem's, carried over from before the
   *  decision — a decided hint can't be re-explained, so this is
   *  whatever was stored (often null: most hints are decided without
   *  ever being explained). */
  explanation: string | null;
  /** Which language the above is in. A decided hint is past the point
   *  where it could be regenerated, so a reader in the other language
   *  is shown no note rather than one they cannot read. */
  explanationLocale: string | null;
}

export function toDecidedItem(
  row: {
    id: string;
    personId: string;
    score: number;
    summary: HintSummary;
    url: string;
    status: string;
    decidedAt: string;
    decidedBy: string | null;
    explanation: string | null;
    explanationLocale: string | null;
  },
  personName: string,
  decidedByName: string | null,
  viewerId: string | null
): DecidedHintItem {
  return {
    id: row.id,
    personId: row.personId,
    personName,
    score: row.score,
    summary: row.summary,
    url: row.url,
    status: row.status === "accepted" ? "accepted" : "dismissed",
    decidedAt: row.decidedAt,
    decidedByName,
    decidedByMe: !!viewerId && row.decidedBy === viewerId,
    explanation: row.explanation,
    explanationLocale: row.explanationLocale,
  };
}
