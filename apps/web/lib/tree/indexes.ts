import type { TreePayload } from "./types";

// Build the lookup indexes the BFS + layout code needs. Runs once
// per tree load on the client, memoized via useMemo.

export interface TreeIndexes {
  personById: Map<string, import("./types").TreePerson>;
  childrenOf: Map<string, string[]>; // parent_id → child_ids
  parentsOf: Map<string, string[]>;  // child_id  → parent_ids
  partnersOf: Map<string, string[]>;
  // Marriage metadata per partner edge, keyed by the sorted id pair
  // "<minId>|<maxId>" so lookup from either side hits the same entry.
  // Only populated for partner (kind=1) edges that have marriage data
  // or an ended flag. isEnded/endDate come from migration 0037 — a
  // relation is never deleted to record a divorce, only flagged.
  partnerMarriage: Map<
    string,
    { date: string | null; place: string | null; isEnded: boolean; endDate: string | null }
  >;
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
  const partnerMarriage = new Map<
    string,
    { date: string | null; place: string | null; isEnded: boolean; endDate: string | null }
  >();

  for (const rel of payload.relations) {
    const [p1, p2, kind, marriageDate, marriagePlace, endDate] = rel;
    if (kind === 3) {
      push(parentsOf, p1, p2);
      push(childrenOf, p2, p1);
    } else if (kind === 1 || kind === 9) {
      push(partnersOf, p1, p2);
      push(partnersOf, p2, p1);
      if (kind === 1 && (marriageDate || marriagePlace || endDate != null)) {
        partnerMarriage.set(partnerEdgeKey(p1, p2), {
          date: marriageDate ?? null,
          place: marriagePlace ?? null,
          isEnded: endDate != null,
          endDate: endDate || null,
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
