import type {
  GedcomDomain,
  GedcomEdge,
  GedcomEvent,
  GedcomPerson,
} from "@familytree/gedcom";
import { edgeKey } from "@familytree/gedcom";
import { normalizePlaceName } from "@/lib/db/place-resolver";

// Pure row builders: GEDCOM domain → the exact shapes the seeder inserts.
//
// No database, no network, no clock. Everything that decides what a row
// looks like lives here so it can be tested as data, and so the seeder is
// left with nothing but batching and id resolution.
//
// The one rule that shapes all of it: THIS FILE WRITES ONLY `*_raw` DATE
// COLUMNS. The decoded siblings are owned by the DB sync triggers
// (0053, extending 0036/0037/0024). Writing both would mean two decoders
// that can disagree, and the one that loses is whichever ran second —
// which is exactly how the web HZB seeder silently lost every marriage
// date by writing `marriage_date` from a raw the trigger then recomputed
// from null.

/** How many intended rows an import may create. Tuned in the runbook. */
export const TOTAL_ROW_CAP = 50_000;

export interface PersonRow {
  tree_id: string;
  source_id: number;
  name: string;
  first_name: string;
  middle_name: string;
  surname: string;
  nickname: string;
  gender: "M" | "V" | "X";
  birth_date_raw: string | null;
  death_date_raw: string | null;
  alive: boolean | null;
  notes: string;
  is_placeholder: boolean;
}

export interface RelationRow {
  tree_id: string;
  source_id: number;
  person1_id: string;
  person2_id: string;
  kind: "partner" | "parent_child" | "lives_with" | "other";
  marriage_flag: boolean;
  marriage_date_raw: string | null;
  relationship_type: string | null;
  relationship_type_raw: string | null;
  is_ended: boolean;
  end_date_raw: string | null;
  notes: string;
}

export interface LifeEventRow {
  tree_id: string;
  source_id: number;
  person_id: string | null;
  relation_id: string | null;
  kind: string;
  event_date_raw: string | null;
  event_date_end_raw: string | null;
  place_text: string;
  profession: string;
  residence: string;
  specification: string;
  info: string;
  age_at_event: number | null;
}

export interface SourceRow {
  tree_id: string;
  source_id: number;
  title: string;
  citation: string;
}

/** Every distinct, normalized place name the file mentions. */
export function buildPlaceRows(
  treeId: string,
  domain: GedcomDomain
): Array<{ tree_id: string; name: string }> {
  // Keyed on the normalized name, which both matches 0052's
  // (tree_id, name) unique index and collapses two source spellings that
  // differ only in Unicode composition — those would otherwise collide in
  // the insert and fail the whole batch.
  const byName = new Map<string, { tree_id: string; name: string }>();
  const add = (raw: string | null) => {
    if (!raw) return;
    const name = normalizePlaceName(raw);
    if (!name || byName.has(name)) return;
    byName.set(name, { tree_id: treeId, name });
  };

  for (const p of domain.persons) {
    add(p.birthPlace);
    add(p.deathPlace);
  }
  for (const e of domain.edges) {
    add(e.marriagePlace);
    add(e.endPlace);
  }
  for (const e of domain.events) add(e.place);

  return Array.from(byName.values());
}

export function buildPersonRows(treeId: string, persons: GedcomPerson[]): PersonRow[] {
  return persons.map((p) => ({
    tree_id: treeId,
    source_id: p.order,
    name: p.name,
    first_name: p.firstName,
    middle_name: p.middleName,
    surname: p.surname,
    nickname: p.nickname,
    gender: p.gender,
    birth_date_raw: p.birth?.raw?.trim() || null,
    death_date_raw: p.death?.raw?.trim() || null,
    // Only ever false or null. A file that is silent about death does not
    // get read as "alive" — the app's own distinction between "known
    // living" and "unknown" would be destroyed by guessing here.
    alive: p.alive,
    notes: p.notes,
    // GEDCOM has no N.N. convention; a nameless record is a real record
    // with no name, not a placeholder the importer invented.
    is_placeholder: false,
  }));
}

export interface BuiltRelations {
  rows: RelationRow[];
  /**
   * The edge each row came from, parallel to `rows`. Carried rather than
   * looked up: the caller needs the edge again to resolve place FKs, and
   * searching `edges` per row is quadratic — 169 million comparisons on
   * the 13k-person tree.
   */
  sourceEdges: GedcomEdge[];
  /** edgeKey (xref-based) → index into `rows`, for attaching events. */
  keyToIndex: Map<string, number>;
  orphaned: number;
  deduped: number;
}

/**
 * Relations, with xrefs resolved to the uuids the persons insert produced.
 *
 * Canonical ordering is applied on the **uuids**, not the xrefs: the DB
 * CHECK compares person1_id < person2_id, and uuid order has nothing to do
 * with xref order. Doing it on xrefs alone is how a partner row gets
 * rejected by the constraint halfway through a batch.
 */
export function buildRelationRows(
  treeId: string,
  edges: GedcomEdge[],
  personIdByXref: Map<string, string>
): BuiltRelations {
  const rows: RelationRow[] = [];
  const sourceEdges: GedcomEdge[] = [];
  const keyToIndex = new Map<string, number>();
  const seen = new Map<string, number>();
  let orphaned = 0;
  let deduped = 0;

  for (const e of edges) {
    const p1 = personIdByXref.get(e.p1);
    const p2 = personIdByXref.get(e.p2);
    if (!p1 || !p2 || p1 === p2) {
      orphaned++;
      continue;
    }

    let person1_id = p1;
    let person2_id = p2;
    if (e.kind === "partner" || e.kind === "lives_with") {
      if (person1_id > person2_id) {
        [person1_id, person2_id] = [person2_id, person1_id];
      }
    }

    // The unique index is (tree_id, person1_id, person2_id, kind). Two
    // edges landing on the same triple would fail the batch, so collapse
    // them here where we can count it.
    const dbKey = `${person1_id}|${person2_id}|${e.kind}`;
    const existing = seen.get(dbKey);
    if (existing !== undefined) {
      deduped++;
      keyToIndex.set(edgeKey(e.kind, e.p1, e.p2), existing);
      continue;
    }

    const index = rows.length;
    seen.set(dbKey, index);
    keyToIndex.set(edgeKey(e.kind, e.p1, e.p2), index);
    sourceEdges.push(e);
    rows.push({
      tree_id: treeId,
      // Sequential in file order, not `e.order`, so source_id has no gaps
      // where an orphaned or deduped edge used to be.
      source_id: index + 1,
      person1_id,
      person2_id,
      kind: e.kind,
      marriage_flag: e.marriageFlag,
      marriage_date_raw: e.marriage?.raw?.trim() || null,
      relationship_type: e.relationshipType,
      relationship_type_raw: e.relationshipTypeRaw,
      is_ended: e.isEnded,
      end_date_raw: e.end?.raw?.trim() || null,
      notes: e.notes,
    });
  }

  return { rows, sourceEdges, keyToIndex, orphaned, deduped };
}

export interface BuiltEvents {
  rows: LifeEventRow[];
  orphaned: number;
}

/**
 * Life events. An event must attach to a person or a relation (the 0023
 * CHECK); one whose anchor did not survive is counted and skipped rather
 * than inserted with two nulls, which the CHECK would reject anyway.
 */
export function buildEventRows(
  treeId: string,
  events: GedcomEvent[],
  personIdByXref: Map<string, string>,
  relationIdByKey: Map<string, string>
): BuiltEvents {
  const rows: LifeEventRow[] = [];
  let orphaned = 0;

  for (const e of events) {
    const personId = e.personXref ? (personIdByXref.get(e.personXref) ?? null) : null;
    const relationId = e.edge ? (relationIdByKey.get(e.edge) ?? null) : null;
    if (!personId && !relationId) {
      orphaned++;
      continue;
    }
    rows.push({
      tree_id: treeId,
      source_id: rows.length + 1,
      person_id: personId,
      relation_id: relationId,
      kind: e.kind,
      event_date_raw: e.date?.raw?.trim() || null,
      // A BET/FROM range's second date becomes the event's end date —
      // the column 0024 added for exactly this.
      event_date_end_raw: e.dateEnd?.raw?.trim() || null,
      // place_text, not place_id: the place FK is resolved by the seeder
      // once the places insert has produced ids.
      place_text: e.place ? normalizePlaceName(e.place) : "",
      profession: e.profession,
      residence: e.residence,
      specification: e.specification,
      info: e.info,
      age_at_event: e.ageAtEvent,
    });
  }

  return { rows, orphaned };
}

export function buildSourceRows(treeId: string, domain: GedcomDomain): SourceRow[] {
  return domain.sources.map((s, i) => ({
    tree_id: treeId,
    source_id: i + 1,
    title: s.title,
    citation: s.citation,
  }));
}

/**
 * person_sources join rows. A citation pointing at an inline source (no
 * `@S1@` record) has nothing to join to; its text already reached the
 * person's note, so it is dropped here rather than inventing a source row.
 */
export function buildPersonSourceRows(
  domain: GedcomDomain,
  personIdByXref: Map<string, string>,
  sourceIdByXref: Map<string, string>
): Array<{ person_id: string; source_id: string; note: string }> {
  const out: Array<{ person_id: string; source_id: string; note: string }> = [];
  const seen = new Set<string>();

  for (const p of domain.persons) {
    const personId = personIdByXref.get(p.xref);
    if (!personId) continue;
    for (const ref of p.sourceRefs) {
      if (!ref.xref) continue;
      const sourceId = sourceIdByXref.get(ref.xref);
      if (!sourceId) continue;
      // Composite primary key (person_id, source_id) — a person citing the
      // same source twice with different pages would fail the batch.
      const key = `${personId}|${sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ person_id: personId, source_id: sourceId, note: ref.note });
    }
  }
  return out;
}

/**
 * How many rows this file intends to create, counted before anything is
 * written. Over the cap the import is refused as a validation failure with
 * zero rows created — a refusal is recoverable, a half-imported tree that
 * the platform killed mid-batch is not.
 */
export function countIntendedRows(domain: GedcomDomain): number {
  const places = new Set<string>();
  for (const p of domain.persons) {
    if (p.birthPlace) places.add(normalizePlaceName(p.birthPlace));
    if (p.deathPlace) places.add(normalizePlaceName(p.deathPlace));
  }
  for (const e of domain.edges) {
    if (e.marriagePlace) places.add(normalizePlaceName(e.marriagePlace));
    if (e.endPlace) places.add(normalizePlaceName(e.endPlace));
  }
  for (const e of domain.events) if (e.place) places.add(normalizePlaceName(e.place));

  const personSources = domain.persons.reduce(
    (n, p) => n + p.sourceRefs.filter((r) => r.xref).length,
    0
  );

  return (
    places.size +
    domain.persons.length +
    domain.edges.length +
    domain.events.length +
    domain.sources.length +
    personSources
  );
}
