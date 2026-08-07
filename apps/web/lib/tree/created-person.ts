// Putting a just-created person into the payload the canvas is holding.
//
// Both viewers fetch the tree once and then keep it in memory: moving
// the focus is a history.pushState, not a navigation, and router.refresh()
// only re-renders the server shell around the client canvas. So a person
// created in the drawer has nowhere to appear from — the payload was
// fetched before they existed, and nothing asks for it again until the
// whole app is reloaded.
//
// That is not a cosmetic gap. An editor added a child, saw the tree stay
// exactly as it was, concluded it hadn't worked and added them again —
// three times, three real rows, all of them invisible until the next
// day's reload. The remedy is the same optimistic patch the rest of the
// drawer already does for edits and relations: put the person and the
// edge that was just written into the local payload, and let the next
// revalidation confirm them.

import type { TreePayload, TreePerson, TreeRelation } from "./types";

/**
 * The edge createPersonAndLink just wrote, in payload tuple form.
 *
 * kind 3 is (child, parent) — see types.ts — so the two parent_child
 * roles differ only in which id goes first, and getting that backwards
 * would hang the new person off the wrong end of the family. Partner
 * (kind 1) is symmetric and stored id-sorted, matching how addRelation
 * canonicalizes it server-side.
 */
export function createdRelationTuple(
  role: "parent" | "partner" | "child",
  anchorId: string,
  newPersonId: string
): TreeRelation {
  if (role === "parent") {
    return [anchorId, newPersonId, 3, null, null, null, null, null];
  }
  if (role === "child") {
    return [newPersonId, anchorId, 3, null, null, null, null, null];
  }
  const [p1, p2] =
    anchorId < newPersonId ? [anchorId, newPersonId] : [newPersonId, anchorId];
  return [p1, p2, 1, null, null, null, null, null];
}

/** Relation identity — metadata after `kind` is associated data. */
const relKey = (r: TreeRelation) => `${r[0]},${r[1]},${r[2]}`;

/**
 * Payload with `person` and `relations` folded in.
 *
 * Returns the *same* payload object when there is nothing new to add, so
 * a caller inside a setState can bail out without re-indexing a 13k-row
 * tree. Person and relations are deduped independently: a retry that
 * already added the person may still be missing its edge.
 */
export function withCreatedPerson(
  payload: TreePayload,
  person: TreePerson,
  relations: TreeRelation[]
): TreePayload {
  const personIsNew = !payload.persons.some((p) => p.id === person.id);
  const known = new Set(payload.relations.map(relKey));
  const freshRelations = relations.filter((r) => !known.has(relKey(r)));
  if (!personIsNew && freshRelations.length === 0) return payload;
  return {
    ...payload,
    persons: personIsNew ? [...payload.persons, person] : payload.persons,
    relations:
      freshRelations.length > 0
        ? [...payload.relations, ...freshRelations]
        : payload.relations,
  };
}

/**
 * A created person in payload shape.
 *
 * Everything the slim payload would carry for a brand-new row: no dates,
 * no places, no avatar. `notes: null` is the loaded/not-loaded sentinel
 * the drawer reads to decide whether to fetch details, and null is
 * correct here — the drawer should ask the server, not assume empty.
 */
export function createdTreePerson(created: {
  id: string;
  name: string;
  firstName: string;
  surname: string;
  gender: "M" | "V" | "X";
  updatedAt: string;
}): TreePerson {
  return {
    id: created.id,
    name: created.name,
    gender: created.gender,
    nickname: "",
    firstName: created.firstName,
    middleName: "",
    surname: created.surname,
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    hidden: false,
    avatarPath: null,
    avatarUrl: null,
    nameLower: created.name.toLowerCase(),
    surnameLower: created.surname.toLowerCase(),
    updatedAt: created.updatedAt,
  };
}
