// One search engine, re-exported for every box that needs one.
//
// Importing from "@/lib/search" rather than from the individual files
// keeps the internals free to move; the scoring table in particular is
// going to want tuning against real queries, and no caller should be
// reaching past this door to reach it.

export {
  searchPersons,
  searchParsed,
  type PersonHit,
  type SearchablePerson,
  type SearchOptions,
} from "./persons";

export {
  parseQuery,
  tokenizeName,
  isParticle,
  yearOfDate,
  YEAR_TOLERANCE,
  type ParsedQuery,
  type NameTerm,
  type YearTerm,
  type YearField,
} from "./query";

export { phoneticKey, phoneticPrefix } from "./phonetic";
export { boundedDistance, maxEditsFor, withinTypoRange } from "./distance";
