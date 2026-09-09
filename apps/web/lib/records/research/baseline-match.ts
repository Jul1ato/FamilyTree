// Frozen pre-research matcher for evaluation only; never imported by production routes.
// "Is this person on the document somebody we already have?"
//
// Pure and in-memory, over the same slim payload the canvas draws from.
// The caller fetches that payload with the CALLER'S OWN Supabase client
// and p_include_hidden=false, which is the entire privacy story: a hidden
// person is not in the array, so they can never be offered as a match,
// suggested as a duplicate, or revealed by the shape of a candidate list.
//
// Two things this deliberately does not do:
//
//   * It does not guess. A score is a number with a reason attached, and
//     anything below SUGGEST_MIN is shown as a list for a human to pick
//     from rather than resolved for them.
//
//   * It does not merge people. The strongest outcome is a *suggestion*
//     that this record belongs to an existing person; nothing in this file
//     writes, and the applier only ever adds to a matched person.
//
// The hard rejects matter more than the scores. Two Willem de Groots born
// eleven years apart are two men, however identical their names look, and
// duplicating one of them into the other's record is the failure mode a
// family actually notices.

import { fold } from "@/lib/text/fold";
import type { TreePerson } from "@/lib/tree/types";
import type { MatchCandidate, MatchReason, PersonDecision } from "../plan";

/** At or above this, the panel pre-selects "this is them". */
export const SUGGEST_MIN = 60;
/** Below this a person is not worth showing at all. */
export const CANDIDATE_MIN = 25;
/** A longer list is a list nobody reads. */
export const MAX_CANDIDATES = 5;
/**
 * Years apart before two people are certainly not the same person.
 * Three, not one: partial dates, ages stated as "oud 34 jaren", and
 * registrations filed months after the event all drift by a year or two.
 */
export const YEAR_CONFLICT = 3;

export interface MatchTarget {
  name: string;
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  birthDateRaw: string;
  birthPlace: string;
  deathDateRaw: string;
  deathPlace: string;
}

/**
 * A candidate as the matcher knows it. The conflict list and the row
 * snapshot are added by to-plan.ts, which is the only thing that needs
 * them — keeping them out of here is what lets this file be a pure
 * scoring function over the payload.
 */
export type ScoredCandidate = Omit<MatchCandidate, "conflicts" | "snapshot">;

export interface MatchResult {
  candidates: ScoredCandidate[];
  suggestion: PersonDecision;
}

/**
 * The first plausible year in a date string.
 *
 * Dates arrive in every shape this app has ever seen: ISO from the
 * decoder ("1897-03-12"), Dutch civil order from a transcription
 * ("12-03-1897"), a bare year, "ca. 1890", "voor 1900". Scanning for the
 * first four-digit run that could be a year handles all of them without
 * needing to know which one it is looking at.
 */
export function yearOf(raw: string | null | undefined): number | null {
  if (!raw) return null;
  for (const m of raw.matchAll(/\d{4}/g)) {
    const n = Number(m[0]);
    if (n >= 1000 && n <= 2200) return n;
  }
  return null;
}

/** Same place, allowing for "Aalten" vs "Aalten, Gelderland". */
function placeMatches(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const x = fold((a ?? "").trim());
  const y = fold((b ?? "").trim());
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

interface Scored {
  score: number;
  reasons: MatchReason[];
  /** A conflict no score can outweigh. */
  rejected: boolean;
}

function scoreOne(target: MatchTarget, person: TreePerson): Scored {
  const reasons: MatchReason[] = [];
  let score = 0;

  // ── Hard rejects, before anything is added up ──────────────────────
  //
  // A reject is not a low score. Names on Dutch records repeat down a
  // family for four generations, so a perfect name match plus an
  // impossible birth year is exactly the case that has to lose.

  const tBirth = yearOf(target.birthDateRaw);
  const pBirth = yearOf(person.birth);
  if (
    tBirth !== null &&
    pBirth !== null &&
    Math.abs(tBirth - pBirth) > YEAR_CONFLICT
  ) {
    return { score: 0, reasons: [], rejected: true };
  }

  const tDeath = yearOf(target.deathDateRaw);
  const pDeath = yearOf(person.death);
  if (
    tDeath !== null &&
    pDeath !== null &&
    Math.abs(tDeath - pDeath) > YEAR_CONFLICT
  ) {
    return { score: 0, reasons: [], rejected: true };
  }

  // Only when both sides actually say. X means "nobody recorded it",
  // which is not evidence of anything — and a misread hand is far more
  // likely than a woman named as the father.
  if (
    target.gender !== "X" &&
    person.gender !== "X" &&
    target.gender !== person.gender
  ) {
    return { score: 0, reasons: [], rejected: true };
  }

  // ── Name ───────────────────────────────────────────────────────────

  const tName = fold(target.name.trim());
  const pName = fold((person.name ?? "").trim());
  if (tName && pName && tName === pName) {
    score += 50;
    reasons.push("nameExact");
  }

  const tSurname = fold(target.surname.trim());
  const pSurname = fold((person.surname ?? "").trim());
  if (tSurname && pSurname && tSurname === pSurname) {
    score += 20;
    reasons.push("surname");
  }

  const tFirst = fold(target.firstName.trim());
  const pFirst = fold((person.firstName ?? "").trim());
  if (tFirst && pFirst) {
    if (tFirst === pFirst) {
      score += 15;
      reasons.push("firstName");
    } else if (
      // "Wilhelmus" / "Wilhelm", "Jan" / "Johannes" — a prefix is weak
      // evidence, and three characters is the shortest run that is not
      // simply a common Dutch opening syllable.
      Math.min(tFirst.length, pFirst.length) >= 3 &&
      (tFirst.startsWith(pFirst) || pFirst.startsWith(tFirst))
    ) {
      score += 8;
      reasons.push("firstNamePrefix");
    }
  }

  // ── Dates ──────────────────────────────────────────────────────────

  if (tBirth !== null && pBirth !== null) {
    const diff = Math.abs(tBirth - pBirth);
    if (diff === 0) {
      score += 25;
      reasons.push("birthYearExact");
    } else if (diff <= 2) {
      score += 10;
      reasons.push("birthYearClose");
    }
  }

  if (tDeath !== null && pDeath !== null) {
    const diff = Math.abs(tDeath - pDeath);
    if (diff === 0) {
      score += 25;
      reasons.push("deathYearExact");
    } else if (diff <= 2) {
      score += 10;
      reasons.push("deathYearClose");
    }
  }

  // ── Places ─────────────────────────────────────────────────────────
  //
  // Additive only. Two records naming different villages are routine —
  // born in one, registered in the next — so a mismatch says nothing and
  // never subtracts.

  if (placeMatches(target.birthPlace, person.birthPlace)) {
    score += 10;
    reasons.push("birthPlace");
  }
  if (placeMatches(target.deathPlace, person.deathPlace)) {
    score += 10;
    reasons.push("deathPlace");
  }

  return { score, reasons, rejected: false };
}

/**
 * Rank the tree against one person on a document.
 *
 * @param exclude person ids already spoken for by another item in the
 *   same plan. Two people on one certificate are two different people,
 *   and letting both resolve to the same row is how a father becomes his
 *   own son.
 */
export function matchPerson(
  target: MatchTarget,
  persons: readonly TreePerson[],
  exclude?: ReadonlySet<string>,
): MatchResult {
  // Nothing to match on. A witness recorded only as "de vader" is a real
  // entry on a real document and still cannot be looked up.
  const hasName =
    !!target.name.trim() ||
    !!target.firstName.trim() ||
    !!target.surname.trim();
  if (!hasName) {
    return { candidates: [], suggestion: { kind: "skip" } };
  }

  const scored: ScoredCandidate[] = [];
  for (const person of persons) {
    if (exclude?.has(person.id)) continue;
    const { score, reasons, rejected } = scoreOne(target, person);
    if (rejected || score < CANDIDATE_MIN) continue;
    scored.push({
      personId: person.id,
      name: person.name || "N.N.",
      birth: person.birth,
      death: person.death,
      birthPlace: person.birthPlace,
      score,
      reasons,
    });
  }

  // Score first; id second so a tie doesn't reorder between two runs over
  // the same payload — a review resumed tomorrow should show the same
  // list in the same order it was left in.
  scored.sort(
    (a, b) => b.score - a.score || (a.personId < b.personId ? -1 : 1),
  );

  const candidates = scored.slice(0, MAX_CANDIDATES);
  const best = candidates[0];

  // A clear winner needs to be both strong and alone: two candidates
  // within ten points of each other are a question, not an answer, however
  // high they both score.
  const contested =
    candidates.length > 1 && best && candidates[1].score >= best.score - 10;

  const suggestion: PersonDecision =
    best && best.score >= SUGGEST_MIN && !contested
      ? { kind: "match", personId: best.personId }
      : { kind: "create" };

  return { candidates, suggestion };
}
