import type { TreeIndexes } from "../indexes";
import { partnerEdgeKey } from "../indexes";

// Dates arrive as `YYYY`, `YYYY-MM`, or `YYYY-MM-DD` (already
// lexicographically sortable — see displayableDate in fetch.ts), or
// occasionally `DD-MM-YYYY` (a raw pre-formatted fallback). Normalize
// the latter so one legacy row doesn't scramble an otherwise-clean
// chronological sort.
function normalizeDateKey(date: string | null | undefined): string | null {
  if (!date) return null;
  const ddmmyyyy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(date);
  if (ddmmyyyy) return `${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}`;
  return date;
}

/**
 * Sort key for ordering `bloodId`'s spouses left→right chronologically.
 * Preference order: the marriage date on the partner edge itself; else
 * the birth of the eldest child shared by this specific couple; else
 * the spouse's death date; else "" (unknown — sorts last).
 *
 * Never use `isEnded`/divorce status here: a marriage that ended by
 * death (e.g. a widowed-then-remarried grandparent) is not "less of a
 * first marriage" than one that ended in divorce, and both must still
 * rank by when they started.
 */
export function marriageSortKey(
  bloodId: string,
  spouseId: string,
  indexes: TreeIndexes
): string {
  const marriage = indexes.partnerMarriage.get(
    partnerEdgeKey(bloodId, spouseId)
  );
  const marriageDate = normalizeDateKey(marriage?.date ?? null);
  if (marriageDate) return marriageDate;

  const bloodKids = new Set(indexes.childrenOf.get(bloodId) ?? []);
  const spouseKids = indexes.childrenOf.get(spouseId) ?? [];
  let eldestBirth: string | null = null;
  for (const kid of spouseKids) {
    if (!bloodKids.has(kid)) continue;
    const birth = normalizeDateKey(indexes.personById.get(kid)?.birth ?? null);
    if (birth && (eldestBirth === null || birth < eldestBirth)) {
      eldestBirth = birth;
    }
  }
  if (eldestBirth) return eldestBirth;

  const deathDate = normalizeDateKey(
    indexes.personById.get(spouseId)?.death ?? null
  );
  if (deathDate) return deathDate;

  return "";
}

/**
 * Comparator for `bloodId`'s spouse array: DESCENDING by
 * `marriageSortKey` (unknown keys are "", which sorts last under
 * descending order with no special-casing needed), ascending-id
 * tiebreak. Combined with the untouched `[...spouses.slice(1), blood,
 * spouses[0]]` / `[leftSp, core, rightSp]` member-order construction in
 * formUnit/makeUnit, this puts the earliest-married spouse on the left
 * and the latest on the right; date-free spouse arrays degenerate to
 * today's ascending-id order, so undated fixtures/goldens see zero
 * churn.
 */
export function compareSpousesChronological(
  bloodId: string,
  a: string,
  b: string,
  indexes: TreeIndexes
): number {
  const ka = marriageSortKey(bloodId, a, indexes);
  const kb = marriageSortKey(bloodId, b, indexes);
  if (ka !== kb) return ka < kb ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
}
