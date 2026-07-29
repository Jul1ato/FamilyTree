// Compact shape shipped from server → client for the tree viewer.
// Mirrors the crmn111/FamilyTreePOC shape so the client code stays close
// to that reference, but keyed by DB uuids instead of Haza integer IDs.

export interface TreePerson {
  id: string;               // uuid
  name: string;
  gender: "M" | "V" | "X";
  nickname: string;
  firstName: string;
  middleName: string;
  surname: string;
  birth: string | null;     // decoded, best-effort
  birthRaw: string | null;  // original Haza encoding — null until drawer loads details
  birthPlace: string | null; // resolved from persons.birth_place_id → places.name
  death: string | null;
  deathRaw: string | null;  // same — null until drawer loads details
  deathPlace: string | null;
  alive: boolean | null;
  // null = not yet loaded from the server; "" or a real string = loaded.
  // The slim tree payload omits notes; the drawer fetches them lazily.
  notes: string | null;
  isPlaceholder: boolean;
  // True when the person has been hidden via the privacy controls.
  // Only owners/admins ever see `true` — for viewers/editors the
  // person is filtered out of the payload server-side, so the default
  // is `false`. Optional for backward compat with IDB entries cached
  // before this field existed.
  hidden?: boolean;
  avatarPath: string | null; // storage path in person-avatars bucket
  // Public URL, precomputed server-side at normalize time so cards
  // don't rebuild the string on every render. Optional for backward
  // compat with IDB entries cached before this field existed — the
  // render path falls back to avatarPath.
  avatarUrl?: string | null;
  // Precomputed lowercase forms for the search loop — saves 26k
  // toLowerCase allocations per keystroke on a 13k tree. Optional for
  // backward compat with stale IDB entries; search falls back to a
  // per-call toLowerCase if missing.
  nameLower?: string;
  surnameLower?: string;
  updatedAt: string;        // ISO — used as optimistic-lock token by editor
}

// Relation encoded as a 6-tuple:
//   [person1_uuid, person2_uuid, kind, marriageDate, marriagePlace, endDate]
// kind: 1=partner, 3=parent_child (p1 is child of p2), 9=lives_with
// marriageDate / marriagePlace are non-null only for kind=1 (partner)
// and only when present in the Haza source.
//
// We collapse "partner" into a single code on the wire — the UI
// doesn't care about married vs unmarried at layout time.
//
// endDate (slot 5, added in migration 0037) is only meaningful for
// kind=1 (partner):
//   null       = not ended (or not a partner relation)
//   ""         = ended, date unknown
//   "YYYY..."  = ended, decoded date
// A relation is never deleted to record a divorce/separation — only
// this flag flips. Undoing a divorce mark flips it back to null.
//
// The tuple grew from 3 to 5 slots in migration 0021, then to 6 in
// migration 0037. Consumers that read slots [3]-[5] must handle
// `undefined` (legacy IDB-cached payloads) as equivalent to `null`.
export type TreeRelation = [
  string,
  string,
  1 | 3 | 9,
  string | null,
  string | null,
  string | null,
];

export interface TreePayload {
  persons: TreePerson[];
  relations: TreeRelation[];
}
