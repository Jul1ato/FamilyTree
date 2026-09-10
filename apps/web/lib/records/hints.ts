// Scoring for the nightly record-finds scan (Vondsten).
//
// Pure, no network, no clock beyond what's passed in — unit-testable the
// same way lib/records/match.ts is, and for the same reason: this is the
// only thing standing between a common surname and a person's drawer
// filling up with noise. The cron route (api/cron/record-hints) is the
// only caller; keeping the scoring here rather than inline is what makes
// it testable without a live openarch.nl call.
//
// match.json is a different primitive from search.json: keyless,
// deterministic, and — verified live — carrying NO event date, only an
// eventplace array. So unlike lib/records/match.ts, there is no year
// arithmetic here at all; the year match is already guaranteed by the
// query (match.json only returns records mentioning the name AND the
// birth year), and place is the only corroborating signal left.

import { fold } from "@/lib/text/fold";
import type { OpenarchMatchDoc } from "./providers/openarch-client";

/** Every match.json doc already matched on name + birth year — that's
 *  what the endpoint is. This is the floor every hint starts from. */
const BASE_SCORE = 40;
/** Civil registration (BS = Burgerlijke Stand) is the primary source a
 *  Dutch genealogist would go straight for — clerk-recorded, indexed. */
const CIVIL_REGISTRATION_BONUS = 25;
/** Church registers (DTB = Doop-Trouw-Begraaf) predate 1811 and are a
 *  transcription of a transcription — still good evidence, less direct. */
const CHURCH_REGISTER_BONUS = 10;
/** A population register entry is a household snapshot, not an event —
 *  useful corroboration, weakest of the three named source tiers. */
const POPULATION_REGISTER_BONUS = 5;
/** The strongest signal available at all: this doc's place lines up with
 *  a place the tree already has on record for this person. */
const PLACE_MATCH_BONUS = 20;

/**
 * More than this many hits for one name+birthyear and the individual
 * matches stop being trustworthy on name and year alone — Jan de Vries
 * born 1880 is not one person. Verified live: "Jan de Vries"/1880 alone
 * returns thousands of population-register hits with no way to tell them
 * apart without a place.
 */
export const FLOOD_THRESHOLD = 40;
/** What a flooded, place-uncorroborated hit is capped at — visible, but
 *  never mistaken for a confident match. */
export const FLOOD_CAP = 25;

export interface HintCandidate {
  name: string;
  firstName: string;
  surname: string;
  birthPlace: string | null;
  deathPlace: string | null;
}

/** Same substring-both-ways rule as match.ts's placeMatches, kept
 *  separate: that one is unexported, and match.json's `place` is a
 *  joined eventplace array rather than a single field. */
function placeMatches(a: string, b: string | null | undefined): boolean {
  const x = fold(a.trim());
  const y = fold((b ?? "").trim());
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function sourceTierBonus(sourceType: string): number {
  const t = fold(sourceType);
  if (t.startsWith("bs ")) return CIVIL_REGISTRATION_BONUS;
  if (t.startsWith("dtb ")) return CHURCH_REGISTER_BONUS;
  if (t === "bevolkingsregister") return POPULATION_REGISTER_BONUS;
  return 0;
}

function placeBonus(doc: OpenarchMatchDoc, candidate: HintCandidate): number {
  return placeMatches(doc.place, candidate.birthPlace) ||
    placeMatches(doc.place, candidate.deathPlace)
    ? PLACE_MATCH_BONUS
    : 0;
}

/** 40–100. Every input already matched on name and birth year; this is
 *  about how much the source type and place add on top of that. */
export function scoreHint(doc: OpenarchMatchDoc, candidate: HintCandidate): number {
  const score = BASE_SCORE + sourceTierBonus(doc.sourceType) + placeBonus(doc, candidate);
  return Math.min(score, 100);
}

/**
 * The common-name defense. Applied AFTER scoreHint, over the full result
 * count for this person's match.json call: past FLOOD_THRESHOLD hits, a
 * doc keeps its score only if its place corroborates the tree's own
 * record — otherwise it is capped at FLOOD_CAP, still visible in the
 * inbox but never presented as a confident match.
 */
export function floodGuard(
  totalDocs: number,
  doc: OpenarchMatchDoc,
  candidate: HintCandidate,
  score: number
): number {
  if (totalDocs <= FLOOD_THRESHOLD) return score;
  return placeBonus(doc, candidate) > 0 ? score : Math.min(score, FLOOD_CAP);
}

/** What gets sent to match.json — first+last preferred, the bare `name`
 *  field only when a person has no separated parts to offer. */
export function composeMatchName(candidate: {
  name: string;
  firstName: string;
  surname: string;
}): string {
  const parts = [candidate.firstName, candidate.surname].filter(Boolean).join(" ").trim();
  return parts || candidate.name.trim();
}

/** record_hints.summary — everything a reviewer sees before opening the
 *  hint, and everything transparency requires: what was searched for, and
 *  what the archive said back. Nothing about anybody else on the record —
 *  that only exists once a hint is hydrated and resolved. */
export interface HintSummary {
  extractedFacts?: import("./facts").ExtractedFacts;
  matched_name: string;
  birth_year: number;
  eventtype: string;
  eventplace: string;
  sourcetype: string;
  archive: string;
}

export function buildHintSummary(
  doc: OpenarchMatchDoc,
  matchedName: string,
  birthYear: number
): HintSummary {
  return {
    matched_name: matchedName,
    birth_year: birthYear,
    eventtype: doc.eventType,
    eventplace: doc.place,
    sourcetype: doc.sourceType,
    archive: doc.archive,
  };
}
