import { buildIndexes } from "./indexes";
import { yearOf } from "../date";
import { computeRelatedSet, type FilterMode } from "./pedigree-v3";
import type { TreePayload, TreePerson, TreeRelation } from "./types";

// Narrows a full tree payload down to what one share link is scoped to,
// and strips the fields a session-less visitor has no business seeing.
// Kept dependency-pure (no supabase, no fetch) so the scope math and the
// sanitizing are each one assertion away from a test, rather than living
// inside a route handler where the only way to check them is to open a
// URL.
//
// The set itself is computeRelatedSet(..., mode, ...) — the same function
// the viewer, the print model, and BranchShareForm's preview all call, so
// a share link never shows a different set of people than the person who
// minted it previewed.

export interface ShareScope {
  rootPersonId: string;
  mode: FilterMode;
  gensUp: number;
  gensDown: number;
  showPhotos: boolean;
  // Both optional and default off — a share created before these
  // existed (or a caller, like the old tests, that doesn't pass them)
  // gets byte-identical output to before this file grew them.
  hideLiving?: boolean;
  yearOnlyDates?: boolean;
}

// A living person's presumed-dead cutoff, GEDCOM-style: nobody with a
// known birth year this far back is still alive, no matter what the
// `alive` flag (imported from Haza, often unset) says.
const PRESUMED_DEAD_AGE = 110;

/**
 * `alive === null` (never recorded) is treated as living — the same
 * "unknown fails toward showing less" rule as everywhere else in this
 * codebase's privacy handling. Exported so its truth table can be
 * pinned in tests independent of the sanitizer around it.
 */
export function isConsideredLiving(
  p: Pick<TreePerson, "alive" | "death" | "deathPlace" | "birth">,
  nowYear: number
): boolean {
  if (p.alive === false) return false;
  if (p.death || p.deathPlace) return false;
  const birthYear = yearOf(p.birth);
  if (birthYear && nowYear - Number(birthYear) >= PRESUMED_DEAD_AGE) return false;
  return true;
}

function sanitizePerson(
  p: TreePerson,
  opts: { showPhotos: boolean; hideLivingDetails: boolean; yearOnlyDates: boolean }
): TreePerson {
  let birth = p.birth;
  let birthPlace = p.birthPlace;
  let death = p.death;
  // Nothing left to sign when photos are off, or when this person's
  // living details are hidden — dropping the path here (rather than
  // only at the route, which re-signs from avatarPath) keeps this
  // function the single source of truth for what a share payload may
  // contain.
  let avatarPath = opts.showPhotos ? p.avatarPath : null;

  if (opts.hideLivingDetails) {
    birth = null;
    birthPlace = null;
    avatarPath = null;
  }
  if (opts.yearOnlyDates) {
    birth = birth ? yearOf(birth) : birth;
    death = death ? yearOf(death) : death;
  }

  return {
    ...p,
    birth,
    birthPlace,
    death,
    notes: null,
    birthRaw: null,
    deathRaw: null,
    hidden: false,
    avatarUrl: undefined,
    avatarPath,
  };
}

// endDate carries three distinct meanings (see TreeRelation's doc
// comment): null = not ended, "" = ended but the date is unknown, a
// real string = ended on that date. Only the third case truncates; the
// other two must survive untouched or "ended, unknown date" silently
// turns into "never ended".
function truncateEndDateToYear(d: string | null | undefined): string | null {
  if (d === null || d === undefined) return null;
  if (d === "") return "";
  return yearOf(d) ?? "";
}

function sanitizeRelation(
  r: TreeRelation,
  livingIds: Set<string>,
  hideLiving: boolean,
  yearOnlyDates: boolean
): TreeRelation {
  const [p1, p2, kind, marriageDate, marriagePlace, endDate, endPlace, relType] = r;
  // Only partner relations (kind 1) ever carry date/place metadata.
  if (kind !== 1) return r;

  if (hideLiving && (livingIds.has(p1) || livingIds.has(p2))) {
    return [p1, p2, kind, null, null, null, null, relType];
  }
  if (yearOnlyDates) {
    return [
      p1,
      p2,
      kind,
      marriageDate ? yearOf(marriageDate) : marriageDate,
      marriagePlace,
      truncateEndDateToYear(endDate),
      endPlace,
      relType,
    ];
  }
  return r;
}

export function restrictPayloadToShare(
  payload: TreePayload,
  scope: ShareScope,
  nowYear: number = new Date().getFullYear()
): TreePayload | null {
  const {
    rootPersonId,
    mode,
    gensUp,
    gensDown,
    showPhotos,
    hideLiving = false,
    yearOnlyDates = false,
  } = scope;
  const indexes = buildIndexes(payload);
  // Root missing → null in every mode, INCLUDING "everyone" — which
  // otherwise ignores the root entirely (computeRelatedSet short-
  // circuits to the whole tree before ever looking at it). A share whose
  // root person was deleted must die uniformly, not keep working for
  // "everyone" while every other mode goes dark.
  if (!indexes.personById.has(rootPersonId)) return null;

  const allowed = computeRelatedSet(indexes, rootPersonId, mode, {
    gensUp,
    gensDown,
  });

  const scopedPersons = payload.persons.filter((p) => allowed.has(p.id));
  const livingIds = hideLiving
    ? new Set(
        scopedPersons.filter((p) => isConsideredLiving(p, nowYear)).map((p) => p.id)
      )
    : new Set<string>();

  return {
    persons: scopedPersons.map((p) =>
      sanitizePerson(p, {
        showPhotos,
        hideLivingDetails: hideLiving && livingIds.has(p.id),
        yearOnlyDates,
      })
    ),
    relations: payload.relations
      .filter((r) => allowed.has(r[0]) && allowed.has(r[1]))
      .map((r) => sanitizeRelation(r, livingIds, hideLiving, yearOnlyDates)),
  };
}
