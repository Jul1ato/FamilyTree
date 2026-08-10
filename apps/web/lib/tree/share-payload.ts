import { buildIndexes } from "./indexes";
import { computeRelatedSet, type FilterMode } from "./pedigree-v3";
import type { TreePayload, TreePerson } from "./types";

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
}

function sanitizePerson(p: TreePerson, showPhotos: boolean): TreePerson {
  return {
    ...p,
    notes: null,
    birthRaw: null,
    deathRaw: null,
    hidden: false,
    avatarUrl: undefined,
    // Nothing left to sign when photos are off — dropping the path here
    // (rather than only at the route) keeps this function the single
    // source of truth for what a share payload may contain.
    avatarPath: showPhotos ? p.avatarPath : null,
  };
}

export function restrictPayloadToShare(
  payload: TreePayload,
  scope: ShareScope
): TreePayload | null {
  const { rootPersonId, mode, gensUp, gensDown, showPhotos } = scope;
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

  return {
    persons: payload.persons
      .filter((p) => allowed.has(p.id))
      .map((p) => sanitizePerson(p, showPhotos)),
    relations: payload.relations.filter(
      (r) => allowed.has(r[0]) && allowed.has(r[1])
    ),
  };
}
