// Ranked person search: one engine, every search box.
//
// There were three different "find a person" implementations in this app
// and all three were `name.toLowerCase().includes(query)`. That rule has
// three failure modes a family notices immediately:
//
//   * It cannot spell. "Janszen" finds nothing when the tree says
//     "Jansen", even though they are the same man in two registers.
//   * It cannot count. A year typed into it matches nothing at all,
//     because no name contains the characters "1890".
//   * It cannot rank. The first twenty rows in payload order are not the
//     twenty best answers, they are the twenty earliest source ids.
//
// This module is the fix, and it is deliberately one module rather than
// three: a search that ranks differently in the toolbar than in the
// parent picker is a search whose results nobody can predict, and the
// same argument already forced `fold` to be shared between the matcher
// and the AI tools.
//
// Everything here is pure and in-memory. Privacy is the caller's job and
// stays that way: hidden people are absent from the array that gets
// passed in, so they cannot be ranked, hinted at, or counted.

import { boundedDistance, maxEditsFor } from "./distance";
import { isDistinctiveKey, phoneticKey, phoneticPrefix } from "./phonetic";
import {
  parseQuery,
  tokenizeName,
  isParticle,
  yearOfDate,
  YEAR_TOLERANCE,
  type ParsedQuery,
  type YearTerm,
} from "./query";

/**
 * The shape the engine needs. `TreePerson` satisfies it as-is, and so
 * does a row read straight out of Postgres for the cross-tree search —
 * which is the point: both searches then rank by identical rules.
 */
export interface SearchablePerson {
  id: string;
  name: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  nickname?: string;
  birth?: string | null;
  death?: string | null;
}

export interface PersonHit<P extends SearchablePerson> {
  person: P;
  /** Roughly 0-100. Comparable only within one result list. */
  score: number;
  /**
   * True when the spelling did not literally occur — the person was
   * reached by typo tolerance or by sound. The UI marks these, because
   * "why is Jansen in my results for Janszen" deserves an answer on the
   * row rather than in a help page.
   */
  fuzzy: boolean;
  /** The token that earned the fuzzy match, for that same explanation. */
  matchedText: string | null;
  /** The person's year that satisfied a year term, when one was typed. */
  matchedYear: number | null;
}

// ── Scores ────────────────────────────────────────────────────────────
//
// One table, so the ordering decisions are visible in one place instead
// of scattered through the loop. The gaps between the tiers matter more
// than the absolute numbers: an exact hit must beat a prefix hit even
// when the prefix hit is on a "better" field, and every literal hit must
// beat every fuzzy one, because a user who typed a name exactly right is
// never asking for the approximate answer.

const S_EXACT = 100;
const S_PREFIX = 90;
const S_INITIAL = 66;      // "j" against "jan" — real, but barely evidence
const S_CONTAINS = 74;
const S_PHONETIC = 64;     // sounds the same: Meijer / Meyer
const S_TYPO_BASE = 72;    // minus 14 per edit: 58 at one, 44 at two
const S_TYPO_STEP = 14;
const S_PHONETIC_PREFIX = 36; // Jansz / Jansen — the clerk stopped early

/** Below this a person is not worth showing at all. */
const MIN_SCORE = 30;

/** A term shorter than this is an initial, not a name. */
const INITIAL_MAX_LEN = 2;

/** Letters an abbreviation must share with the word it stands for. */
const MIN_ABBREV_PREFIX = 3;

/** How many leading characters two tokens have in common. */
function sharedPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/**
 * Field weights.
 *
 * Nearly flat on purpose. In these registers a surname is as likely to
 * be the thing someone half-remembers as a first name is, and the two
 * are constantly each other ("Willems" is both). The small demotions for
 * middle names and nicknames only break ties.
 */
const W_SURNAME = 1;
const W_FIRST = 1;
const W_FULLNAME = 0.95;
const W_NICKNAME = 0.92;
const W_MIDDLE = 0.88;

/** A matched particle counts, but must not dilute the real tokens. */
const PARTICLE_WEIGHT = 0.25;

/** Extra for a person whose name is *only* what was searched for. */
const SPECIFICITY_BONUS = 8;
/** Extra when every real term matched letter for letter. */
const ALL_EXACT_BONUS = 6;
/** Extra for a year term the person actually satisfies. */
const YEAR_BONUS = 30;
const YEAR_BONUS_STEP = 8;

interface IndexedToken {
  text: string;
  key: string;
  weight: number;
  particle: boolean;
}

interface IndexedPerson<P extends SearchablePerson> {
  person: P;
  tokens: IndexedToken[];
  /** Non-particle token count — the denominator for specificity. */
  realTokens: number;
  birthYear: number | null;
  deathYear: number | null;
}

/**
 * Indexes are built once per person array and cached against it.
 *
 * The viewer holds one payload object for the life of a tree and hands
 * the same `persons` array to the search on every keystroke, so keying
 * the cache on array identity gets a rebuild exactly when the payload
 * actually changes — which is also precisely when a mutation has made
 * the old index wrong. A WeakMap so a closed tree's index is collectable
 * with its payload.
 */
const indexCache = new WeakMap<object, IndexedPerson<never>[]>();

function pushTokens(
  into: Map<string, IndexedToken>,
  value: string | null | undefined,
  weight: number
): void {
  if (!value) return;
  for (const text of tokenizeName(value)) {
    const existing = into.get(text);
    // The same token usually arrives twice — once from `surname`, once
    // from inside `name`. Keep the strongest field it appeared in.
    if (existing) {
      if (weight > existing.weight) existing.weight = weight;
      continue;
    }
    into.set(text, {
      text,
      key: phoneticKey(text),
      weight,
      particle: isParticle(text),
    });
  }
}

function indexPerson<P extends SearchablePerson>(person: P): IndexedPerson<P> {
  const byText = new Map<string, IndexedToken>();
  // Surname and first name first, so their weights win the dedupe
  // against the same word arriving later from the full name.
  pushTokens(byText, person.surname, W_SURNAME);
  pushTokens(byText, person.firstName, W_FIRST);
  pushTokens(byText, person.nickname, W_NICKNAME);
  pushTokens(byText, person.middleName, W_MIDDLE);
  pushTokens(byText, person.name, W_FULLNAME);

  const tokens = [...byText.values()];
  return {
    person,
    tokens,
    realTokens: tokens.reduce((n, tok) => n + (tok.particle ? 0 : 1), 0),
    birthYear: yearOfDate(person.birth),
    deathYear: yearOfDate(person.death),
  };
}

function getIndex<P extends SearchablePerson>(
  persons: readonly P[]
): IndexedPerson<P>[] {
  const cached = indexCache.get(persons as unknown as object);
  if (cached) return cached as unknown as IndexedPerson<P>[];
  const built = persons.map(indexPerson);
  indexCache.set(persons as unknown as object, built as unknown as IndexedPerson<never>[]);
  return built;
}

// ── Matching one term against one person ──────────────────────────────

interface TermMatch {
  score: number;
  fuzzy: boolean;
  text: string;
}

/**
 * Best score for one query term across one person's tokens.
 *
 * Two passes, and the order is a performance decision as much as a
 * correctness one. The literal pass is `indexOf` arithmetic over a
 * handful of short strings; the fuzzy pass allocates distance rows. Most
 * people in a 13,000-person tree are settled by the literal pass finding
 * nothing and the fuzzy pass rejecting on length in one comparison, so
 * the expensive half runs on almost nobody.
 */
function matchTerm(
  term: { text: string; key: string },
  tokens: IndexedToken[]
): TermMatch | null {
  const isInitial = term.text.length <= INITIAL_MAX_LEN;
  let best: TermMatch | null = null;

  for (const tok of tokens) {
    let raw = 0;
    if (tok.text === term.text) {
      raw = S_EXACT;
    } else if (tok.text.startsWith(term.text)) {
      raw = isInitial ? S_INITIAL : S_PREFIX;
    } else if (!isInitial && tok.text.includes(term.text)) {
      raw = S_CONTAINS;
    }
    if (raw === 0) continue;
    const score = raw * tok.weight;
    if (!best || score > best.score) {
      best = { score, fuzzy: false, text: tok.text };
    }
    // Nothing can beat an exact hit on a full-weight field.
    if (raw === S_EXACT && tok.weight === 1) return best;
  }

  if (best) return best;
  // An initial is one or two letters; every fuzzy rule below would turn
  // it into a match for half the tree.
  if (isInitial) return null;

  const budget = maxEditsFor(term.text.length);
  // A key that carries fewer than two consonants describes a syllable
  // shape rather than a name, and matching on it makes every short first
  // name a hit for every other one.
  const keyUsable = isDistinctiveKey(term.key);

  for (const tok of tokens) {
    let raw = 0;

    if (keyUsable && tok.key === term.key) {
      raw = S_PHONETIC;
    }

    if (budget > 0 && Math.abs(tok.text.length - term.text.length) <= budget) {
      const d = boundedDistance(term.text, tok.text, budget);
      if (d <= budget) {
        const typo = S_TYPO_BASE - S_TYPO_STEP * d;
        if (typo > raw) raw = typo;
      }
    }

    if (
      raw === 0 &&
      phoneticPrefix(term.key, tok.key) &&
      // Phonetic keys alone are far too generous here: "groot" keys to
      // 472 and "geertrui" to 4727, so one is a prefix of the other
      // while the words share nothing but a G and an R. The case this
      // tier exists for is an ABBREVIATION — a clerk who wrote "Jansz"
      // and meant "Janszoon" — and an abbreviation starts with the same
      // letters as the word it stands for. Requiring that agreement in
      // spelling as well as in sound keeps "Jansz"/"Jansen" and drops
      // the coincidences.
      sharedPrefix(term.text, tok.text) >= MIN_ABBREV_PREFIX
    ) {
      raw = S_PHONETIC_PREFIX;
    }

    if (raw === 0) continue;
    const score = raw * tok.weight;
    if (!best || score > best.score) {
      best = { score, fuzzy: true, text: tok.text };
    }
  }

  return best;
}

// ── Year terms ────────────────────────────────────────────────────────

type YearVerdict =
  | { kind: "match"; year: number; distance: number }
  | { kind: "unknown" }
  | { kind: "conflict" };

/** How far a known year sits outside the term's range. 0 when inside. */
function distanceToRange(year: number, term: YearTerm): number {
  if (year < term.from) return term.from - year;
  if (year > term.to) return year - term.to;
  return 0;
}

function judgeYear<P extends SearchablePerson>(
  term: YearTerm,
  indexed: IndexedPerson<P>
): YearVerdict {
  const candidates: Array<number | null> =
    term.field === "birth"
      ? [indexed.birthYear]
      : term.field === "death"
        ? [indexed.deathYear]
        : [indexed.birthYear, indexed.deathYear];

  let bestDistance: number | null = null;
  let bestYear = 0;
  let anyKnown = false;
  for (const year of candidates) {
    if (year === null) continue;
    anyKnown = true;
    const d = distanceToRange(year, term);
    if (bestDistance === null || d < bestDistance) {
      bestDistance = d;
      bestYear = year;
    }
  }

  // Nothing recorded. Not a match and not a contradiction — a person
  // whose dates were never written down is exactly who a family is
  // usually looking for, so they stay in the list and sort below the
  // people the year confirms.
  if (!anyKnown || bestDistance === null) return { kind: "unknown" };
  if (bestDistance > YEAR_TOLERANCE) return { kind: "conflict" };
  return { kind: "match", year: bestYear, distance: bestDistance };
}

// ── The search ────────────────────────────────────────────────────────

export interface SearchOptions<P extends SearchablePerson = SearchablePerson> {
  /** Stop after this many results. Ranking still considers everyone. */
  limit?: number;
  /** Drop a person before scoring — placeholders, already-linked ids. */
  exclude?: (person: P) => boolean;
}

/**
 * Rank `persons` against `raw`, best first.
 *
 * Returns [] for an empty query rather than everyone: every caller here
 * renders the result as a dropdown, and a dropdown of the whole tree is
 * not a useful thing to have appear under a search box.
 */
export function searchPersons<P extends SearchablePerson>(
  persons: readonly P[],
  raw: string,
  options: SearchOptions<P> = {}
): PersonHit<P>[] {
  const parsed = parseQuery(raw, phoneticKey);
  if (parsed.empty) return [];
  return searchParsed(persons, parsed, options);
}

/**
 * Same, for a caller that already parsed the query.
 *
 * The cross-tree search needs this: it parses once, sends the name terms
 * to Postgres to narrow 200,000 rows down to a few hundred candidates,
 * then ranks the candidates here with the identical rules the in-tree
 * search uses.
 */
export function searchParsed<P extends SearchablePerson>(
  persons: readonly P[],
  parsed: ParsedQuery,
  options: SearchOptions<P> = {}
): PersonHit<P>[] {
  if (parsed.empty) return [];

  const index = getIndex(persons);
  const hits: Array<PersonHit<P> & { yearRanked: number }> = [];
  const realTerms = parsed.names.filter((t) => !t.particle);
  // A query of nothing but particles ("van der") is still a query, and
  // the only sensible reading is that the particles are the name.
  const requiredTerms = realTerms.length > 0 ? realTerms : parsed.names;
  const optionalTerms =
    realTerms.length > 0 ? parsed.names.filter((t) => t.particle) : [];

  for (const entry of index) {
    if (options.exclude?.(entry.person)) continue;

    let total = 0;
    let weight = 0;
    let fuzzy = false;
    let matchedText: string | null = null;
    let allExact = true;
    let matchedTokens = 0;
    let rejected = false;

    for (const term of requiredTerms) {
      const m = matchTerm(term, entry.tokens);
      // AND semantics. "jan de groot" must not return every Jan — a
      // term the person cannot satisfy at all ends them here.
      if (!m) {
        rejected = true;
        break;
      }
      total += m.score;
      weight += 1;
      matchedTokens += 1;
      if (m.fuzzy) {
        fuzzy = true;
        if (!matchedText) matchedText = m.text;
      }
      if (m.score < S_EXACT) allExact = false;
    }
    if (rejected) continue;

    // Particles never reject. Half the archives file "de Groot" under
    // G and write the "de" somewhere else entirely, so a missing "de"
    // is a filing convention, not a different family.
    for (const term of optionalTerms) {
      const m = matchTerm(term, entry.tokens);
      if (!m) continue;
      total += m.score * PARTICLE_WEIGHT;
      weight += PARTICLE_WEIGHT;
      matchedTokens += 1;
      if (m.fuzzy) fuzzy = true;
    }

    let score = weight > 0 ? total / weight : 0;

    // Years. A term the person contradicts removes them: filtering out
    // the two Jan de Groots born a generation away from the one asked
    // for is the entire reason to type a year.
    let matchedYear: number | null = null;
    let yearsSatisfied = 0;
    let yearConflict = false;
    for (const term of parsed.years) {
      const verdict = judgeYear(term, entry);
      if (verdict.kind === "conflict") {
        yearConflict = true;
        break;
      }
      if (verdict.kind === "match") {
        yearsSatisfied += 1;
        score += YEAR_BONUS - YEAR_BONUS_STEP * verdict.distance;
        if (matchedYear === null) matchedYear = verdict.year;
      }
    }
    if (yearConflict) continue;

    // A bare year query ("1890") is a question about dates, so a person
    // with no dates at all is not an answer to it. With a name in the
    // query the opposite holds, and the undated person stays.
    if (requiredTerms.length === 0 && yearsSatisfied === 0) continue;

    if (weight > 0) {
      if (allExact && requiredTerms.length > 0) score += ALL_EXACT_BONUS;
      // "Jan" the person beats "Jan Willem Hendrik de Groot" for the
      // query "Jan": the shorter name is more likely to be what was
      // meant, and this is the only signal that says so.
      const denom = Math.max(entry.realTokens, matchedTokens, 1);
      score += SPECIFICITY_BONUS * (matchedTokens / denom);
    } else {
      // Year-only query: everyone starts level and the year bonus,
      // already added above, is the whole ranking.
      score += 40;
    }

    if (score < MIN_SCORE) continue;

    hits.push({
      person: entry.person,
      score,
      fuzzy,
      matchedText: fuzzy ? matchedText : null,
      matchedYear,
      // People the year confirms sort above people whose dates are
      // simply unrecorded, however well their name scored.
      yearRanked: parsed.years.length > 0 ? yearsSatisfied : 0,
    });
  }

  hits.sort(
    (a, b) =>
      b.yearRanked - a.yearRanked ||
      b.score - a.score ||
      a.person.name.localeCompare(b.person.name) ||
      // Ids last, so a list re-opened tomorrow is in the same order it
      // was left in rather than in whatever order the scan happened to
      // produce.
      (a.person.id < b.person.id ? -1 : 1)
  );

  const limit = options.limit ?? hits.length;
  return hits.slice(0, limit).map(({ yearRanked: _yearRanked, ...hit }) => hit);
}
