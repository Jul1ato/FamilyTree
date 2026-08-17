import type { PartnerRelationshipType, TreePayload } from "./types";

// Build the lookup indexes the BFS + layout code needs. Runs once
// per tree load on the client, memoized via useMemo.

// Metadata for one partner edge. isEnded/endDate/endPlace record a
// divorce or separation (migrations 0037 + 0044) — a relation is never
// deleted to record one, only flagged. relationshipType (0044) says what
// the relationship *was*, which is orthogonal: a divorced marriage is
// `{ relationshipType: "married", isEnded: true }`.
export interface PartnerEdgeInfo {
  date: string | null;
  place: string | null;
  isEnded: boolean;
  endDate: string | null;
  endPlace: string | null;
  relationshipType: PartnerRelationshipType | null;
}

export interface TreeIndexes {
  personById: Map<string, import("./types").TreePerson>;
  childrenOf: Map<string, string[]>; // parent_id → child_ids
  parentsOf: Map<string, string[]>;  // child_id  → parent_ids
  partnersOf: Map<string, string[]>;
  // Marriage metadata per partner edge, keyed by the sorted id pair
  // "<minId>|<maxId>" so lookup from either side hits the same entry.
  // Populated for partner (kind=1) edges that carry any metadata. kind=9
  // (lives_with) tuples only appear in a payload cached before migration
  // 0069 converted every such row to a partner row — see the kind===9
  // branch below.
  partnerMarriage: Map<string, PartnerEdgeInfo>;
}

export function partnerEdgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function buildIndexes(payload: TreePayload): TreeIndexes {
  const personById = new Map<string, import("./types").TreePerson>();
  for (const p of payload.persons) {
    // Defensive dedup — the server should already dedupe, but the POC
    // hit the same class of bug from a second-writer blank row slipping
    // in. Prefer whichever entry has a real name.
    const existing = personById.get(p.id);
    if (!existing || (!(existing.name ?? "").trim() && (p.name ?? "").trim())) {
      personById.set(p.id, p);
    }
  }

  const childrenOf = new Map<string, string[]>();
  const parentsOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  const partnerMarriage = new Map<string, PartnerEdgeInfo>();

  for (const rel of payload.relations) {
    // Slots 6 and 7 read as `undefined` on payloads cached in IndexedDB
    // before migration 0044 — treated as null throughout.
    const [p1, p2, kind, marriageDate, marriagePlace, endDate, endPlace, relationshipType] =
      rel;
    if (kind === 3) {
      push(parentsOf, p1, p2);
      push(childrenOf, p2, p1);
    } else if (kind === 1 || kind === 9) {
      push(partnersOf, p1, p2);
      push(partnersOf, p2, p1);
      if (kind === 9) {
        // Only reachable from a payload cached in IndexedDB before this
        // tree's relations were converted (migration 0069) — a fresh
        // fetch never returns kind=9 anymore. Synthesize the same shape
        // the converted row now has server-side, so the drawer renders
        // it identically (editable, typed living_together) until the
        // cache refreshes.
        partnerMarriage.set(partnerEdgeKey(p1, p2), {
          date: null,
          place: null,
          isEnded: false,
          endDate: null,
          endPlace: null,
          relationshipType: "living_together",
        });
      } else if (
        marriageDate ||
        marriagePlace ||
        endDate != null ||
        relationshipType
      ) {
        partnerMarriage.set(partnerEdgeKey(p1, p2), {
          date: marriageDate ?? null,
          place: marriagePlace ?? null,
          isEnded: endDate != null,
          endDate: endDate || null,
          endPlace: endPlace ?? null,
          relationshipType: relationshipType ?? null,
        });
      }
    }
  }

  return { personById, childrenOf, parentsOf, partnersOf, partnerMarriage };
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}
