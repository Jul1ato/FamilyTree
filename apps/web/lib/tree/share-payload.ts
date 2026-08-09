import { buildIndexes } from "./indexes";
import { computeRelatedSet } from "./pedigree-v3";
import type { TreePayload, TreePerson } from "./types";

// Narrows a full tree payload down to one shared branch, and strips the
// fields a session-less visitor has no business seeing. Kept dependency-
// pure (no supabase, no fetch) so the branch math and the sanitizing are
// each one assertion away from a test, rather than living inside a route
// handler where the only way to check them is to open a URL.
//
// The set itself is computeRelatedSet(..., "branch", ...) — the same
// function the viewer, the print model, and BranchShareForm's preview all
// call, so a share link never shows a different branch than the person
// who minted it previewed.

function sanitizePerson(p: TreePerson): TreePerson {
  return {
    ...p,
    notes: null,
    birthRaw: null,
    deathRaw: null,
    hidden: false,
    avatarUrl: undefined,
  };
}

export function restrictPayloadToBranch(
  payload: TreePayload,
  rootId: string,
  gensDown: number
): TreePayload | null {
  const indexes = buildIndexes(payload);
  if (!indexes.personById.has(rootId)) return null;

  const allowed = computeRelatedSet(indexes, rootId, "branch", { gensDown });

  return {
    persons: payload.persons.filter((p) => allowed.has(p.id)).map(sanitizePerson),
    relations: payload.relations.filter(
      (r) => allowed.has(r[0]) && allowed.has(r[1])
    ),
  };
}
