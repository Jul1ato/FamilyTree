// What the user typed, read as a genealogist would read it.
//
// "jan 1890" is not a name containing the characters 1890. It is a
// person called Jan, born or died around 1890, and a search box that
// cannot tell those apart makes the year worse than useless — it filters
// out every Jan in the tree, because no name contains a year.
//
// So the query is parsed, not matched. Four-digit runs become year
// constraints; everything else becomes a name token. The optional
// sigils (*/† for born/died) are the ones written on the cards and in
// the registers themselves, so people who already think in them can use
// them, and everybody else gets the same answer by typing the year on
// its own.

import { fold } from "@/lib/text/fold";

/**
 * Years this far apart still count as the same year.
 *
 * Two, matching the "close" band in the record matcher. A birth
 * registered in January for a child born in December, an age stated as
 * "oud 34 jaren", a transcription that read a 3 as an 8 — all of them
 * land within a year or two, and a search that insists on the exact
 * digit finds nothing precisely when the user is least sure.
 */
export const YEAR_TOLERANCE = 2;

/** Plausible bounds for something that is meant to be a year. */
const YEAR_MIN = 1000;
const YEAR_MAX = 2200;

export type YearField = "birth" | "death" | "any";

export interface YearTerm {
  /** Which date the constraint applies to. */
  field: YearField;
  /** Inclusive range. A single year arrives as from === to. */
  from: number;
  to: number;
}

export interface NameTerm {
  /** Folded, punctuation-stripped. */
  text: string;
  /** Phonetic key, computed once here rather than per candidate. */
  key: string;
  /**
   * Tussenvoegsels ("van", "de", "der") and the like. Present in the
   * query, but never the reason a person is excluded — half the archives
   * write "de Groot" and the other half write "Groot, de".
   */
  particle: boolean;
}

export interface ParsedQuery {
  /** Non-empty when the user typed anything at all. */
  raw: string;
  names: NameTerm[];
  years: YearTerm[];
  /**
   * True when there is nothing to search for. An all-whitespace query,
   * or one that parsed down to nothing.
   */
  empty: boolean;
}

/**
 * Dutch name particles.
 *
 * The list is deliberately the common set and not the exhaustive one:
 * every entry here is a word that stops being able to reject a person,
 * so a rare particle left off the list costs far less than a real
 * surname wrongly added to it. "Ten" and "Ter" earn their place because
 * "ten Boom" and "ter Horst" are frequent enough in these registers to
 * be typed as part of the name.
 */
const PARTICLES = new Set([
  "van", "de", "der", "den", "het", "te", "ten", "ter", "op", "in", "aan",
  "bij", "tot", "uit", "voor", "the", "d", "t", "s", "von", "du", "la",
  "le", "di", "da", "dos", "of",
]);

export function isParticle(token: string): boolean {
  return PARTICLES.has(token);
}

/**
 * Split a name into comparable tokens.
 *
 * Anything that is not a letter or a digit is a boundary, which handles
 * the hyphen in "Jan-Willem", the comma in "Groot, Jan de" and the
 * apostrophe in "'s-Gravenhage" with one rule. The pieces are folded, so
 * "Gróót" and "groot" arrive identical — the same fold the record
 * matcher and the AI tools use, because a search and a match score that
 * disagree about accents is a pair nobody can reason about.
 */
export function tokenizeName(value: string): string[] {
  if (!value) return [];
  return fold(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((tok) => tok.length > 0);
}

/** A 4-digit run that could plausibly be a year. */
function asYear(token: string): number | null {
  if (!/^\d{4}$/.test(token)) return null;
  const n = Number(token);
  return n >= YEAR_MIN && n <= YEAR_MAX ? n : null;
}

/**
 * Strip a leading born/died sigil and say which one it was.
 *
 * `*` and `°` are the conventional "born" marks, `†` and `+` the "died"
 * ones; `b:`/`d:` are there for anyone who reaches for a keyboard
 * shortcut instead. Everything else is unmarked and matches either date.
 */
function readSigil(token: string): { field: YearField; rest: string } {
  if (token.startsWith("*") || token.startsWith("°")) {
    return { field: "birth", rest: token.slice(1) };
  }
  if (token.startsWith("†") || token.startsWith("+")) {
    return { field: "death", rest: token.slice(1) };
  }
  const lower = token.toLowerCase();
  if (lower.startsWith("b:")) return { field: "birth", rest: token.slice(2) };
  if (lower.startsWith("d:")) return { field: "death", rest: token.slice(2) };
  return { field: "any", rest: token };
}

/**
 * Read one whitespace-delimited chunk as a year constraint, or return
 * null to let it fall through to the name path.
 *
 * Accepts "1890", "*1890", "1890-1900" and "1890..1900". The range forms
 * check both sides before committing: "1890-1900" is a range, but
 * "Fokke-1890" is not, and neither is a house number.
 */
function readYearTerm(chunk: string): YearTerm | null {
  const { field, rest } = readSigil(chunk);
  if (!rest) return null;

  const single = asYear(rest);
  if (single !== null) return { field, from: single, to: single };

  const range = rest.match(/^(\d{4})\s*(?:-|–|—|\.\.)\s*(\d{4})$/);
  if (range) {
    const lo = asYear(range[1]);
    const hi = asYear(range[2]);
    if (lo !== null && hi !== null) {
      return {
        field,
        from: Math.min(lo, hi),
        to: Math.max(lo, hi),
      };
    }
  }
  return null;
}

/**
 * Parse a raw search string.
 *
 * Cheap enough to run on every keystroke — the expensive half of a
 * search is the scan over people, and this runs once before it.
 */
export function parseQuery(raw: string, phonetic: (t: string) => string): ParsedQuery {
  const trimmed = raw.trim();
  if (!trimmed) return { raw, names: [], years: [], empty: true };

  const names: NameTerm[] = [];
  const years: YearTerm[] = [];

  for (const chunk of trimmed.split(/\s+/)) {
    const year = readYearTerm(chunk);
    if (year) {
      years.push(year);
      continue;
    }
    // Not a year: everything letter-ish in the chunk is a name token.
    // A chunk can produce more than one ("groot,jan" pasted from a list).
    for (const tok of tokenizeName(chunk)) {
      names.push({
        text: tok,
        key: phonetic(tok),
        particle: isParticle(tok),
      });
    }
  }

  return {
    raw,
    names,
    years,
    empty: names.length === 0 && years.length === 0,
  };
}

/**
 * The first plausible year in a stored date.
 *
 * Same shape-agnostic scan the record matcher uses: dates in this app
 * arrive as ISO from the decoder, as Dutch civil order from a
 * transcription, as a bare year, or as "ca. 1890" — and search has to
 * cope with all of them without being told which it is holding.
 */
export function yearOfDate(raw: string | null | undefined): number | null {
  if (!raw) return null;
  for (const m of raw.matchAll(/\d{4}/g)) {
    const n = Number(m[0]);
    if (n >= YEAR_MIN && n <= YEAR_MAX) return n;
  }
  return null;
}
