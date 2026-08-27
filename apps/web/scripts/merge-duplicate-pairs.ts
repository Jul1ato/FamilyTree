// Batch duplicate-person merge generator.
//
// Same duplicate pairs duplicate-pairs-report.ts finds (2026-04-21 HZB
// import merged overlapping source files; the thin copy is the "seam"
// record) — this script goes one step further: it classifies every pair
// as auto-mergeable or not, computes the exact set of relation/
// life_event/attachment repoints a merge would require, and (optionally)
// emits a reviewable SQL file modeled on the first real merge that
// shipped, supabase/data-fixes/2026-08-26-degroot-merge.sql.
//
// This script is READ-ONLY against the database — it never writes.
// `--emit-sql` only writes a *file*; nothing it produces is executed
// here. A human reviews the SQL and runs it by hand with
// `supabase db query --linked -f <file>`.
//
// Run:
//   cd apps/web && npx tsx scripts/merge-duplicate-pairs.ts [--dry-run] [--emit-sql [path]]
//
// Output:
//   <scratchpad>/batch-merge-plan.json   (dry-run plan, always written)
//   supabase/data-fixes/2026-08-28-batch-merge-01.sql  (only with --emit-sql)

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const TREE_ID = "1f048d24-2bc5-4489-bdda-a07d42d8e0e9";
const JULIAN_UID = "c2468970-ddab-43fc-9929-5425d8e5af75";

const APPS_WEB_DIR = process.cwd();
const REPO_ROOT = path.resolve(APPS_WEB_DIR, "..", "..");
const ENV_FILE = path.resolve(APPS_WEB_DIR, ".env.local");
const DEFAULT_SQL_PATH = path.resolve(
  REPO_ROOT,
  "supabase",
  "data-fixes",
  "2026-08-28-batch-merge-01.sql"
);
const PLAN_JSON_PATH =
  "/private/tmp/claude-501/-Users-juliandegroot-HOME-ALL-Business-Home-familytree/2a823327-3489-4965-ba8f-3f81bf6dbe21/scratchpad/batch-merge-plan.json";

// ─── .env.local parsing (copied from duplicate-pairs-report.ts) ────────

function loadEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = readFileSync(file, "utf8");
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = loadEnv(ENV_FILE);
const SUPABASE_URL = env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(`Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in ${ENV_FILE}`);
  process.exit(1);
}

const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// ─── Types ───────────────────────────────────────────────────────────

interface PersonRow {
  id: string;
  name: string;
  first_name: string;
  middle_name: string;
  surname: string;
  nickname: string;
  gender: string | null;
  birth_date: string | null;
  death_date: string | null;
  birth_place_id: string | null;
  death_place_id: string | null;
  alive: boolean | null;
  notes: string;
  source_id: number | null;
  created_at: string;
}

type RelKind = "partner" | "parent_child" | "lives_with" | "other";

interface RelationRow {
  id: string;
  kind: RelKind;
  person1_id: string;
  person2_id: string;
  relationship_type: string | null;
  marriage_flag: boolean;
  marriage_date: string | null;
  marriage_place_id: string | null;
  is_ended: boolean;
  end_date: string | null;
  end_place_id: string | null;
  end_place_text: string;
  notes: string;
  source_id: number | null;
}

interface LifeEventRow {
  id: string;
  person_id: string | null;
  relation_id: string | null;
}

interface IdRow {
  id: string;
  person_id: string;
}

interface PersonSourceRow {
  person_id: string;
  source_id: string;
}

interface Pair {
  key: string;
  canonical: PersonRow;
  dup: PersonRow;
  status: "MERGE" | "SKIP";
  reasons: string[];
}

interface RepointAction {
  relationId: string;
  kind: RelKind;
  oldP1: string;
  oldP2: string;
  newP1: string;
  newP2: string;
  owningPairKeys: string[];
}

interface DropAction {
  relationId: string;
  survivorRelationId: string;
  owningPairKeys: string[];
}

interface RelMeta {
  marriage_date?: string;
  marriage_place_id?: string;
  relationship_type?: string;
  is_ended?: true;
  end_date?: string;
}

// ─── Pagination / batching helpers (copied from duplicate-pairs-report.ts) ──

async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ─── Data loading ────────────────────────────────────────────────────

async function fetchCandidatePersons(): Promise<PersonRow[]> {
  return fetchAllRows<PersonRow>((from, to) =>
    supabase
      .from("persons")
      .select(
        "id, name, first_name, middle_name, surname, nickname, gender, birth_date, death_date, birth_place_id, death_place_id, alive, notes, source_id, created_at"
      )
      .eq("tree_id", TREE_ID)
      .eq("is_placeholder", false)
      .eq("hidden", false)
      .not("birth_date", "is", null)
      .range(from, to)
  );
}

async function fetchDeletionAuditIds(): Promise<Set<string>> {
  const rows = await fetchAllRows<{ original_person_id: string }>((from, to) =>
    supabase.from("deletion_audit").select("original_person_id").eq("tree_id", TREE_ID).range(from, to)
  );
  return new Set(rows.map((r) => r.original_person_id));
}

async function fetchRelationsFull(ids: string[]): Promise<RelationRow[]> {
  const out: RelationRow[] = [];
  const seen = new Set<string>();
  for (const batch of chunk(ids, 40)) {
    if (batch.length === 0) continue;
    const idList = batch.join(",");
    const rows = await fetchAllRows<RelationRow>((from, to) =>
      supabase
        .from("relations")
        .select(
          "id, kind, person1_id, person2_id, relationship_type, marriage_flag, marriage_date, marriage_place_id, is_ended, end_date, end_place_id, end_place_text, notes, source_id"
        )
        .eq("tree_id", TREE_ID)
        .or(`person1_id.in.(${idList}),person2_id.in.(${idList})`)
        .range(from, to)
    );
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

async function fetchLifeEvents(personIds: string[], relationIds: string[]): Promise<LifeEventRow[]> {
  const out: LifeEventRow[] = [];
  const seen = new Set<string>();
  for (const batch of chunk(personIds, 100)) {
    if (batch.length === 0) continue;
    const rows = await fetchAllRows<LifeEventRow>((from, to) =>
      supabase.from("life_events").select("id, person_id, relation_id").in("person_id", batch).range(from, to)
    );
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  for (const batch of chunk(relationIds, 100)) {
    if (batch.length === 0) continue;
    const rows = await fetchAllRows<LifeEventRow>((from, to) =>
      supabase.from("life_events").select("id, person_id, relation_id").in("relation_id", batch).range(from, to)
    );
    for (const r of rows) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  return out;
}

type AttachmentTable = "person_photos" | "medical_conditions" | "occupations" | "person_sources" | "record_hints";

async function fetchRowsByPersonIds<T>(table: AttachmentTable, select: string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (const batch of chunk(ids, 100)) {
    if (batch.length === 0) continue;
    const rows = await fetchAllRows<T>((from, to) =>
      supabase
        .from(table)
        .select(select)
        .in("person_id", batch)
        .range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: unknown }>
    );
    out.push(...rows);
  }
  return out;
}

// ─── Grouping & richness (pair detection identical to duplicate-pairs-report.ts) ──

function groupKey(name: string, birthDate: string): string {
  return `${name.trim().toLowerCase()}|${birthDate}`;
}

function filledFieldCount(p: PersonRow): number {
  let n = 0;
  if (p.death_date) n++;
  if (p.birth_place_id) n++;
  if (p.death_place_id) n++;
  if (p.gender) n++;
  if (p.notes && p.notes.trim() !== "") n++;
  if (p.nickname && p.nickname.trim() !== "") n++;
  if (p.middle_name && p.middle_name.trim() !== "") n++;
  if (p.alive !== null) n++;
  if (p.source_id !== null) n++;
  return n;
}

function groupByPersonId<T extends { person_id: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const arr = m.get(r.person_id);
    if (arr) arr.push(r);
    else m.set(r.person_id, [r]);
  }
  return m;
}

function sqlStr(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function sqlIdList(ids: string[]): string {
  return ids.map(sqlStr).join(", ");
}

// ─── Main ───────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const emitIdx = args.indexOf("--emit-sql");
  let emitSql = false;
  let sqlPath = DEFAULT_SQL_PATH;
  if (emitIdx !== -1) {
    emitSql = true;
    const maybePath = args[emitIdx + 1];
    if (maybePath && !maybePath.startsWith("--")) sqlPath = path.resolve(maybePath);
  }

  console.log(`Reading persons for tree ${TREE_ID} (is_placeholder=false, hidden=false, birth_date not null)…`);
  const [persons, deletedIds] = await Promise.all([fetchCandidatePersons(), fetchDeletionAuditIds()]);
  const eligible = persons.filter((p) => !deletedIds.has(p.id));

  const byKey = new Map<string, PersonRow[]>();
  for (const p of eligible) {
    const key = groupKey(p.name, p.birth_date as string);
    const arr = byKey.get(key);
    if (arr) arr.push(p);
    else byKey.set(key, [p]);
  }
  const dupGroups = [...byKey.entries()].filter(([, rows]) => rows.length > 1);
  console.log(`Found ${dupGroups.length} candidate group(s) with count > 1.`);

  // Assertion: no triples. The whole algorithm assumes pairs.
  const triples = dupGroups.filter(([, rows]) => rows.length !== 2);
  if (triples.length > 0) {
    throw new Error(
      `Expected every duplicate group to be a pair (size 2); found ${triples.length} group(s) with a different size: ` +
        triples.map(([k, rows]) => `${k} (${rows.length})`).join(", ")
    );
  }

  const candidateIds = dupGroups.flatMap(([, rows]) => rows.map((r) => r.id));

  console.log(`Fetching relations touching ${candidateIds.length} candidate persons…`);
  const relations = await fetchRelationsFull(candidateIds);
  const relationIds = relations.map((r) => r.id);

  console.log(`Fetching life_events (by person_id and by relation_id)…`);
  const lifeEvents = await fetchLifeEvents(candidateIds, relationIds);

  console.log(`Fetching attachment counts (photos, medical, occupations, sources, hints)…`);
  const [photoRows, medicalRows, occupationRows, personSourceRows, recordHintRows] = await Promise.all([
    fetchRowsByPersonIds<IdRow>("person_photos", "id, person_id", candidateIds),
    fetchRowsByPersonIds<IdRow>("medical_conditions", "id, person_id", candidateIds),
    fetchRowsByPersonIds<IdRow>("occupations", "id, person_id", candidateIds),
    fetchRowsByPersonIds<PersonSourceRow>("person_sources", "person_id, source_id", candidateIds),
    fetchRowsByPersonIds<IdRow>("record_hints", "id, person_id", candidateIds),
  ]);

  const photosByPerson = groupByPersonId(photoRows);
  const medicalByPerson = groupByPersonId(medicalRows);
  const occupationsByPerson = groupByPersonId(occupationRows);
  const personSourcesByPerson = groupByPersonId(personSourceRows);
  const recordHintsByPerson = groupByPersonId(recordHintRows);

  // ─── Adjacency (raw, unmapped) ──────────────────────────────────────
  const partnersOf = new Map<string, Set<string>>();
  const parentsOf = new Map<string, Set<string>>(); // parentsOf[child] = set of parent ids
  const childrenOf = new Map<string, Set<string>>(); // childrenOf[parent] = set of child ids
  const relationCountOf = new Map<string, number>();

  function addAdj(map: Map<string, Set<string>>, a: string, b: string) {
    const s = map.get(a);
    if (s) s.add(b);
    else map.set(a, new Set([b]));
  }
  function bump(id: string) {
    relationCountOf.set(id, (relationCountOf.get(id) ?? 0) + 1);
  }

  for (const r of relations) {
    if (r.kind === "partner" || r.kind === "lives_with") {
      addAdj(partnersOf, r.person1_id, r.person2_id);
      addAdj(partnersOf, r.person2_id, r.person1_id);
      bump(r.person1_id);
      bump(r.person2_id);
    } else if (r.kind === "parent_child") {
      addAdj(parentsOf, r.person1_id, r.person2_id);
      addAdj(childrenOf, r.person2_id, r.person1_id);
      bump(r.person1_id);
      bump(r.person2_id);
    }
    // 'other' kind: not part of partner/parent/child richness or disjointness checks.
  }

  const lifeEventCountOf = new Map<string, number>();
  for (const le of lifeEvents) {
    if (le.person_id) lifeEventCountOf.set(le.person_id, (lifeEventCountOf.get(le.person_id) ?? 0) + 1);
  }

  // ─── Build pairs: canonical = richer side ───────────────────────────
  function compare(a: PersonRow, b: PersonRow): number {
    const ra = relationCountOf.get(a.id) ?? 0;
    const rb = relationCountOf.get(b.id) ?? 0;
    if (ra !== rb) return rb - ra;
    const la = lifeEventCountOf.get(a.id) ?? 0;
    const lb = lifeEventCountOf.get(b.id) ?? 0;
    if (la !== lb) return lb - la;
    const fa = filledFieldCount(a);
    const fb = filledFieldCount(b);
    if (fa !== fb) return fb - fa;
    const sa = a.source_id ?? Number.MAX_SAFE_INTEGER;
    const sb = b.source_id ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.id.localeCompare(b.id);
  }

  const pairs: Pair[] = dupGroups.map(([key, rows]) => {
    const sorted = [...rows].sort(compare);
    return { key, canonical: sorted[0], dup: sorted[1], status: "MERGE", reasons: [] };
  });

  // Assertion: no person id appears in more than one pair.
  const seenPersonIds = new Set<string>();
  for (const p of pairs) {
    for (const id of [p.canonical.id, p.dup.id]) {
      if (seenPersonIds.has(id)) {
        throw new Error(`Person ${id} appears in more than one pair — invariant violated.`);
      }
      seenPersonIds.add(id);
    }
  }

  // ─── Global map, built over ALL pairs before classification ────────
  const rawGlobalMap = new Map<string, string>(); // dupId -> canonicalId
  const pairKeyOfDup = new Map<string, string>();
  for (const p of pairs) {
    rawGlobalMap.set(p.dup.id, p.canonical.id);
    pairKeyOfDup.set(p.dup.id, p.key);
  }

  // ─── Classification ──────────────────────────────────────────────────
  function mappedSet(s: Set<string> | undefined): Set<string> {
    return new Set([...(s ?? [])].map((id) => rawGlobalMap.get(id) ?? id));
  }
  function disjointFail(aId: string, bId: string, adjacency: Map<string, Set<string>>): boolean {
    const aSet = mappedSet(adjacency.get(aId));
    const bSet = mappedSet(adjacency.get(bId));
    if (aSet.size === 0 || bSet.size === 0) return false;
    for (const x of aSet) if (bSet.has(x)) return false;
    return true;
  }
  function directlyRelated(aId: string, bId: string): RelKind | null {
    for (const r of relations) {
      const touches = (r.person1_id === aId && r.person2_id === bId) || (r.person1_id === bId && r.person2_id === aId);
      if (touches) return r.kind;
    }
    return null;
  }

  for (const p of pairs) {
    const reasons: string[] = [];
    const directKind = directlyRelated(p.canonical.id, p.dup.id);
    if (directKind) {
      reasons.push(
        `dup and canonical are directly related by a '${directKind}' relation — needs manual review, not auto-mergeable`
      );
    }
    if (disjointFail(p.dup.id, p.canonical.id, partnersOf)) {
      reasons.push("partner sets disjoint (dup and canonical are partnered with different, non-overlapping people)");
    }
    if (disjointFail(p.dup.id, p.canonical.id, parentsOf)) {
      reasons.push("parent sets disjoint (dup and canonical have different, non-overlapping parents)");
    }
    if (disjointFail(p.dup.id, p.canonical.id, childrenOf)) {
      reasons.push("children sets disjoint (dup and canonical have different, non-overlapping children)");
    }
    const photoCount = (photosByPerson.get(p.dup.id) ?? []).length;
    const medicalCount = (medicalByPerson.get(p.dup.id) ?? []).length;
    if (photoCount > 0 || medicalCount > 0) {
      reasons.push(`dup has ${photoCount} photo(s) / ${medicalCount} medical condition(s) — never auto-merged`);
    }
    p.reasons = reasons;
    p.status = reasons.length > 0 ? "SKIP" : "MERGE";
  }

  const mergePairs = pairs.filter((p) => p.status === "MERGE");
  const skipPairs = pairs.filter((p) => p.status === "SKIP");

  const dupPairStatus = new Map<string, "MERGE" | "SKIP">();
  for (const p of pairs) dupPairStatus.set(p.dup.id, p.status);

  function isMergeDupId(id: string): boolean {
    return rawGlobalMap.has(id) && dupPairStatus.get(id) === "MERGE";
  }
  function resolve(id: string): string {
    return isMergeDupId(id) ? rawGlobalMap.get(id)! : id;
  }
  function owningPairKeysOf(r: RelationRow): string[] {
    const keys = new Set<string>();
    for (const id of [r.person1_id, r.person2_id]) {
      if (isMergeDupId(id)) keys.add(pairKeyOfDup.get(id)!);
    }
    return [...keys];
  }

  // ─── Relation actions: group by resolved identity ───────────────────
  const relationById = new Map<string, RelationRow>();
  for (const r of relations) relationById.set(r.id, r);

  function identityOf(r: RelationRow): string {
    const mp1 = resolve(r.person1_id);
    const mp2 = resolve(r.person2_id);
    if (mp1 === mp2) {
      throw new Error(
        `Self-loop after mapping on relation ${r.id} (${r.person1_id} / ${r.person2_id} -> ${mp1}). ` +
          `This should be impossible given the direct-edge SKIP guard — aborting rather than emitting broken SQL.`
      );
    }
    if (r.kind === "partner" || r.kind === "lives_with") {
      const lo = mp1 < mp2 ? mp1 : mp2;
      const hi = mp1 < mp2 ? mp2 : mp1;
      return `${r.kind}::${lo}::${hi}`;
    }
    if (r.kind === "parent_child") return `parent_child::${mp1}::${mp2}`;
    return `${r.kind}::${mp1}::${mp2}`;
  }
  function isTouched(r: RelationRow): boolean {
    return resolve(r.person1_id) !== r.person1_id || resolve(r.person2_id) !== r.person2_id;
  }
  function computeMissingMeta(survivor: RelationRow, dupRel: RelationRow): RelMeta {
    const out: RelMeta = {};
    if (!survivor.marriage_date && dupRel.marriage_date) out.marriage_date = dupRel.marriage_date;
    if (!survivor.marriage_place_id && dupRel.marriage_place_id) out.marriage_place_id = dupRel.marriage_place_id;
    if (!survivor.relationship_type && dupRel.relationship_type) out.relationship_type = dupRel.relationship_type;
    if (!survivor.is_ended && dupRel.is_ended) out.is_ended = true;
    if (!survivor.end_date && dupRel.end_date) out.end_date = dupRel.end_date;
    return out;
  }

  const identityGroups = new Map<string, RelationRow[]>();
  for (const r of relations) {
    const key = identityOf(r);
    const arr = identityGroups.get(key);
    if (arr) arr.push(r);
    else identityGroups.set(key, [r]);
  }

  const repoints: RepointAction[] = [];
  const drops: DropAction[] = [];
  const pendingRelationUpdates = new Map<string, RelMeta>();
  function mergeIntoPending(survivorId: string, fields: RelMeta) {
    const existing = pendingRelationUpdates.get(survivorId) ?? {};
    for (const [k, v] of Object.entries(fields)) {
      if (!(k in existing)) (existing as Record<string, unknown>)[k] = v;
    }
    pendingRelationUpdates.set(survivorId, existing);
  }

  for (const group of identityGroups.values()) {
    const touched = group.filter(isTouched).sort((a, b) => a.id.localeCompare(b.id));
    if (touched.length === 0) continue;
    const untouched = group.filter((r) => !isTouched(r));
    if (untouched.length > 1) {
      throw new Error(
        `Anomaly: ${untouched.length} untouched relations share one identity (${untouched.map((r) => r.id).join(", ")}) — ` +
          `this should be impossible given the DB's unique edge index.`
      );
    }

    let survivorId: string;
    let repointTargetId: string | null = null;
    if (untouched.length === 1) {
      survivorId = untouched[0].id;
    } else {
      repointTargetId = touched[0].id;
      survivorId = repointTargetId;
    }

    for (const r of touched) {
      const owningPairKeys = owningPairKeysOf(r);
      if (repointTargetId !== null && r.id === repointTargetId) {
        const mp1 = resolve(r.person1_id);
        const mp2 = resolve(r.person2_id);
        let newP1 = mp1;
        let newP2 = mp2;
        if (r.kind === "partner" || r.kind === "lives_with") {
          if (mp1 > mp2) {
            newP1 = mp2;
            newP2 = mp1;
          }
        }
        // Self-lint: a REPOINT target must never still reference a
        // dup id belonging to a MERGE pair — resolve() should have
        // eliminated that already.
        if (isMergeDupId(newP1) || isMergeDupId(newP2)) {
          throw new Error(`REPOINT target for relation ${r.id} still references an unmapped dup id (${newP1}, ${newP2})`);
        }
        repoints.push({
          relationId: r.id,
          kind: r.kind,
          oldP1: r.person1_id,
          oldP2: r.person2_id,
          newP1,
          newP2,
          owningPairKeys,
        });
      } else {
        drops.push({ relationId: r.id, survivorRelationId: survivorId, owningPairKeys });
        const survivorRow = relationById.get(survivorId)!;
        const missing = computeMissingMeta(survivorRow, r);
        if (Object.keys(missing).length > 0) mergeIntoPending(survivorId, missing);
      }
    }
  }

  // ─── life_events: relation_id repoints (DROP relations) ─────────────
  const dropSurvivorMap = new Map<string, string>();
  for (const d of drops) dropSurvivorMap.set(d.relationId, d.survivorRelationId);
  const lifeEventRelationRepoints: { lifeEventId: string; oldRelationId: string; newRelationId: string }[] = [];
  for (const le of lifeEvents) {
    if (le.relation_id && dropSurvivorMap.has(le.relation_id)) {
      lifeEventRelationRepoints.push({
        lifeEventId: le.id,
        oldRelationId: le.relation_id,
        newRelationId: dropSurvivorMap.get(le.relation_id)!,
      });
    }
  }

  // ─── life_events: person_id repoints ─────────────────────────────────
  const lifeEventPersonRepoints: { pairKey: string; dupId: string; canonicalId: string; ids: string[] }[] = [];
  for (const p of mergePairs) {
    const ids = lifeEvents.filter((le) => le.person_id === p.dup.id).map((le) => le.id);
    if (ids.length > 0) lifeEventPersonRepoints.push({ pairKey: p.key, dupId: p.dup.id, canonicalId: p.canonical.id, ids });
  }

  // ─── Attachment repoints (dup side, count>0 only) ────────────────────
  const occupationRepoints: { pairKey: string; dupId: string; canonicalId: string; ids: string[] }[] = [];
  const personSourceRepoints: { pairKey: string; dupId: string; canonicalId: string; sourceIds: string[] }[] = [];
  const recordHintRepoints: { pairKey: string; dupId: string; canonicalId: string; ids: string[] }[] = [];
  for (const p of mergePairs) {
    const occ = occupationsByPerson.get(p.dup.id) ?? [];
    if (occ.length > 0)
      occupationRepoints.push({ pairKey: p.key, dupId: p.dup.id, canonicalId: p.canonical.id, ids: occ.map((o) => o.id) });
    const srcs = personSourcesByPerson.get(p.dup.id) ?? [];
    if (srcs.length > 0)
      personSourceRepoints.push({
        pairKey: p.key,
        dupId: p.dup.id,
        canonicalId: p.canonical.id,
        sourceIds: srcs.map((s) => s.source_id),
      });
    const hints = recordHintsByPerson.get(p.dup.id) ?? [];
    if (hints.length > 0)
      recordHintRepoints.push({ pairKey: p.key, dupId: p.dup.id, canonicalId: p.canonical.id, ids: hints.map((h) => h.id) });
  }

  // ─── Summary stats ────────────────────────────────────────────────────
  const skipReasonHistogram = new Map<string, number>();
  for (const p of skipPairs) {
    for (const r of p.reasons) {
      // Bucket by the reason's leading phrase so near-identical messages collapse.
      const bucket = r.split(" (")[0].split(" —")[0];
      skipReasonHistogram.set(bucket, (skipReasonHistogram.get(bucket) ?? 0) + 1);
    }
  }

  const repointContainingPairKeys = new Set<string>();
  for (const rp of repoints) for (const k of rp.owningPairKeys) repointContainingPairKeys.add(k);
  const repointContainingPairs = mergePairs
    .filter((p) => repointContainingPairKeys.has(p.key))
    .map((p) => ({
      key: p.key,
      dupName: p.dup.name,
      dupId: p.dup.id,
      canonicalName: p.canonical.name,
      canonicalId: p.canonical.id,
    }));

  // ─── Assemble + write the JSON plan ──────────────────────────────────
  const plan = {
    generatedAt: new Date().toISOString(),
    treeId: TREE_ID,
    totals: {
      candidatePairs: pairs.length,
      mergePairs: mergePairs.length,
      skipPairs: skipPairs.length,
      relationRepoints: repoints.length,
      relationDrops: drops.length,
      relationMetadataUpdates: pendingRelationUpdates.size,
      lifeEventPersonRepoints: lifeEventPersonRepoints.reduce((n, x) => n + x.ids.length, 0),
      lifeEventRelationRepoints: lifeEventRelationRepoints.length,
      occupationRepoints: occupationRepoints.reduce((n, x) => n + x.ids.length, 0),
      personSourceRepoints: personSourceRepoints.reduce((n, x) => n + x.sourceIds.length, 0),
      recordHintRepoints: recordHintRepoints.reduce((n, x) => n + x.ids.length, 0),
    },
    skipReasonHistogram: Object.fromEntries(skipReasonHistogram),
    repointContainingPairs,
    pairs: pairs.map((p) => ({
      key: p.key,
      status: p.status,
      reasons: p.reasons,
      canonical: { id: p.canonical.id, name: p.canonical.name, birth_date: p.canonical.birth_date },
      dup: { id: p.dup.id, name: p.dup.name, birth_date: p.dup.birth_date },
    })),
    relationActions: {
      repoints,
      drops,
      metadataUpdates: [...pendingRelationUpdates.entries()].map(([relationId, fields]) => ({ relationId, fields })),
    },
    lifeEventPersonRepoints,
    lifeEventRelationRepoints,
    occupationRepoints,
    personSourceRepoints,
    recordHintRepoints,
  };

  mkdirSync(path.dirname(PLAN_JSON_PATH), { recursive: true });
  writeFileSync(PLAN_JSON_PATH, JSON.stringify(plan, null, 2), "utf8");

  // ─── Console summary ──────────────────────────────────────────────────
  console.log("");
  console.log(`Candidate pairs: ${pairs.length}`);
  console.log(`  Auto-merge:    ${mergePairs.length}`);
  console.log(`  Skipped:       ${skipPairs.length}`);
  console.log("");
  if (skipPairs.length > 0) {
    console.log("Skipped pairs:");
    for (const p of skipPairs) {
      console.log(`  - ${p.dup.name} (b.${p.dup.birth_date}) — ${p.reasons.join("; ")}`);
    }
    console.log("");
    console.log("Skip reason histogram:");
    for (const [reason, count] of [...skipReasonHistogram.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${count}x  ${reason}`);
    }
    console.log("");
  }
  console.log(`Relation actions: ${repoints.length} REPOINT, ${drops.length} DROP, ${pendingRelationUpdates.size} metadata UPDATE`);
  console.log(
    `Life events: ${plan.totals.lifeEventPersonRepoints} person_id repoints, ${lifeEventRelationRepoints.length} relation_id repoints`
  );
  console.log(
    `Attachments: ${plan.totals.occupationRepoints} occupations, ${plan.totals.personSourceRepoints} person_sources, ${plan.totals.recordHintRepoints} record_hints`
  );
  console.log("");
  if (repointContainingPairs.length > 0) {
    console.log(`Pairs with at least one REPOINT (${repointContainingPairs.length}) — review these first:`);
    for (const p of repointContainingPairs) {
      console.log(`  - ${p.dupName} (${p.dupId}) -> ${p.canonicalName} (${p.canonicalId})`);
    }
  } else {
    console.log("No pairs require a relation REPOINT (every leak edge already has a canonical equivalent).");
  }
  console.log("");
  console.log(`Plan written to: ${PLAN_JSON_PATH}`);

  if (!emitSql) return;

  // ─── SQL generation ────────────────────────────────────────────────
  if (mergePairs.length === 0) {
    console.log("No auto-merge pairs — writing a no-op SQL file.");
  }

  const lines: string[] = [];
  lines.push(
    `-- Batch duplicate-person merge — generated by apps/web/scripts/merge-duplicate-pairs.ts`,
    `-- on ${new Date().toISOString()}.`,
    `--`,
    `-- ${mergePairs.length} auto-merge pair(s) out of ${pairs.length} candidate pair(s)`,
    `-- (${skipPairs.length} skipped — see batch-merge-plan.json for per-pair reasons).`,
    `-- Modeled on supabase/data-fixes/2026-08-26-degroot-merge.sql and`,
    `-- supabase/data-fixes/merge-person-template.sql; read those plus`,
    `-- supabase/data-fixes/README.md before touching this by hand.`,
    `--`,
    `-- ${repoints.length} relation REPOINT(s) across ${repointContainingPairs.length} pair(s) — these move an`,
    `-- edge's endpoint instead of letting it die with the person, and are`,
    `-- the riskiest statements in this file. Review them first:`
  );
  for (const p of repointContainingPairs) {
    lines.push(`--   ${p.dupName} (${p.dupId}) -> ${p.canonicalName} (${p.canonicalId})`);
  }
  lines.push(
    `--`,
    `-- DO NOT RUN AUTOMATICALLY. A human reviews this file, then runs:`,
    `--   supabase db query --linked -f ${path.relative(REPO_ROOT, sqlPath)}`,
    `-- Rollback: Trash page (Prullenbak) restore per person.`,
    ``,
    `begin;`,
    ``,
    `-- History attribution: log_genealogy_change() (migration 0047) reads`,
    `-- auth.uid() and skips logging entirely for bare service-role writes.`,
    `select set_config('request.jwt.claims',`,
    `  '{"sub":"${JULIAN_UID}","role":"authenticated"}', true);`,
    ``
  );

  if (mergePairs.length > 0) {
    lines.push(`-- ─── Pre-flight assertions (one block per merge pair) ─────────────────`, `do $$`, `declare n int;`, `begin`);
    for (const p of mergePairs) {
      const dupId = p.dup.id;
      const expectedRelCount = relations.filter((r) => r.person1_id === dupId || r.person2_id === dupId).length;
      const dupLifeEventIds = lifeEvents.filter((le) => le.person_id === dupId).map((le) => le.id);
      const lowerName = p.dup.name.trim().toLowerCase();
      lines.push(
        `  -- Pair ${p.key}: ${p.dup.name} (${dupId}) -> ${p.canonical.name} (${p.canonical.id})`,
        `  select count(*) into n from persons p`,
        `   where p.id = ${sqlStr(dupId)} and p.tree_id = ${sqlStr(TREE_ID)}`,
        `     and lower(trim(p.name)) = ${sqlStr(lowerName)} and p.birth_date = ${sqlStr(p.dup.birth_date ?? "")};`,
        `  if n <> 1 then raise exception 'pair ${p.key}: dup identity check failed (found %, expected 1)', n; end if;`,
        ``,
        `  select count(*) into n from persons where id = ${sqlStr(p.canonical.id)} and tree_id = ${sqlStr(TREE_ID)};`,
        `  if n <> 1 then raise exception 'pair ${p.key}: canonical missing'; end if;`,
        ``,
        `  select count(*) into n from relations`,
        `   where person1_id = ${sqlStr(dupId)} or person2_id = ${sqlStr(dupId)};`,
        `  if n <> ${expectedRelCount} then raise exception 'pair ${p.key}: dup relation count changed (% <> ${expectedRelCount})', n; end if;`,
        ``,
        `  select count(*) into n from life_events where person_id = ${sqlStr(dupId)};`,
        `  if n <> ${dupLifeEventIds.length} then raise exception 'pair ${p.key}: dup life_event count changed (% <> ${dupLifeEventIds.length})', n; end if;`
      );
      if (dupLifeEventIds.length > 0) {
        lines.push(
          `  select count(*) into n from life_events`,
          `   where person_id = ${sqlStr(dupId)} and id in (${sqlIdList(dupLifeEventIds)});`,
          `  if n <> ${dupLifeEventIds.length} then raise exception 'pair ${p.key}: dup life_event ids changed'; end if;`
        );
      }
      lines.push(
        ``,
        `  select count(*) into n from person_photos where person_id = ${sqlStr(dupId)};`,
        `  if n <> 0 then raise exception 'pair ${p.key}: dup gained a photo, aborting'; end if;`,
        ``,
        `  select count(*) into n from medical_conditions where person_id = ${sqlStr(dupId)};`,
        `  if n <> 0 then raise exception 'pair ${p.key}: dup gained a medical condition, aborting'; end if;`,
        ``
      );
    }
    lines.push(`end $$;`, ``);

    // Phase 1: metadata updates on surviving canonical edges.
    if (pendingRelationUpdates.size > 0) {
      lines.push(`-- ─── Phase 1: metadata copied onto surviving canonical edges ──────────`);
      for (const [survivorId, fields] of pendingRelationUpdates.entries()) {
        const sets: string[] = [];
        if (fields.marriage_date) sets.push(`marriage_date = coalesce(marriage_date, ${sqlStr(fields.marriage_date)})`);
        if (fields.marriage_place_id)
          sets.push(`marriage_place_id = coalesce(marriage_place_id, ${sqlStr(fields.marriage_place_id)})`);
        if (fields.relationship_type)
          sets.push(`relationship_type = coalesce(relationship_type, ${sqlStr(fields.relationship_type)})`);
        if (fields.is_ended) sets.push(`is_ended = true`);
        if (fields.end_date) sets.push(`end_date = coalesce(end_date, ${sqlStr(fields.end_date)})`);
        if (sets.length === 0) continue;
        lines.push(`update relations set`, `  ${sets.join(",\n  ")}`, `where id = ${sqlStr(survivorId)};`, ``);
      }
    }

    // Phase 2: life_events repointed by person_id.
    if (lifeEventPersonRepoints.length > 0) {
      lines.push(`-- ─── Phase 2: life_events repointed by person_id ───────────────────────`);
      for (const rp of lifeEventPersonRepoints) {
        lines.push(
          `update life_events set person_id = ${sqlStr(rp.canonicalId)} -- pair ${rp.pairKey}`,
          ` where person_id = ${sqlStr(rp.dupId)}`,
          `   and id in (${sqlIdList(rp.ids)});`,
          ``
        );
      }
    }

    // Phase 3: life_events repointed by relation_id (DROP relations).
    if (lifeEventRelationRepoints.length > 0) {
      lines.push(`-- ─── Phase 3: life_events repointed by relation_id (relation about to be DROPped) ──`);
      const bySurvivor = new Map<string, string[]>();
      for (const le of lifeEventRelationRepoints) {
        const arr = bySurvivor.get(le.newRelationId);
        if (arr) arr.push(le.lifeEventId);
        else bySurvivor.set(le.newRelationId, [le.lifeEventId]);
      }
      for (const [survivorId, ids] of bySurvivor.entries()) {
        lines.push(
          `update life_events set relation_id = ${sqlStr(survivorId)}`,
          ` where id in (${sqlIdList(ids)});`,
          ``
        );
      }
    }

    // Phase 4: relation endpoint REPOINTs.
    if (repoints.length > 0) {
      lines.push(`-- ─── Phase 4: relation endpoint REPOINTs ────────────────────────────────`);
      for (const rp of repoints) {
        lines.push(
          `-- pair(s): ${rp.owningPairKeys.join(", ")} — was (${rp.oldP1}, ${rp.oldP2})`,
          `update relations set person1_id = ${sqlStr(rp.newP1)}, person2_id = ${sqlStr(rp.newP2)}`,
          ` where id = ${sqlStr(rp.relationId)};`,
          ``
        );
      }
    }

    // Phase 5: occupations / person_sources / record_hints repoints.
    if (occupationRepoints.length + personSourceRepoints.length + recordHintRepoints.length > 0) {
      lines.push(`-- ─── Phase 5: occupations / person_sources / record_hints repoints ────`);
      for (const rp of occupationRepoints) {
        lines.push(
          `update occupations set person_id = ${sqlStr(rp.canonicalId)} -- pair ${rp.pairKey}`,
          ` where person_id = ${sqlStr(rp.dupId)} and id in (${sqlIdList(rp.ids)});`,
          ``
        );
      }
      for (const rp of recordHintRepoints) {
        // record_hints carries unique(person_id, provider, external_id). A dup
        // and its canonical share the same name + birth year, so the nightly
        // Open Archives scan (lib/records/hints.ts) very often found the exact
        // same external record for both — a blind UPDATE here 23505s and
        // aborts the whole batch. Guard the same way as person_sources below:
        // only move a hint the canonical doesn't already have; the rest die
        // with the dup (their data already exists on the surviving person).
        lines.push(
          `update record_hints rh set person_id = ${sqlStr(rp.canonicalId)} -- pair ${rp.pairKey}`,
          ` where rh.person_id = ${sqlStr(rp.dupId)} and rh.id in (${sqlIdList(rp.ids)})`,
          `   and not exists (`,
          `     select 1 from record_hints rh2`,
          `      where rh2.person_id = ${sqlStr(rp.canonicalId)}`,
          `        and rh2.provider = rh.provider and rh2.external_id = rh.external_id`,
          `   );`,
          ``
        );
      }
      for (const rp of personSourceRepoints) {
        lines.push(
          `update person_sources ps set person_id = ${sqlStr(rp.canonicalId)} -- pair ${rp.pairKey}`,
          ` where ps.person_id = ${sqlStr(rp.dupId)}`,
          `   and ps.source_id in (${sqlIdList(rp.sourceIds)})`,
          `   and not exists (`,
          `     select 1 from person_sources ps2`,
          `      where ps2.person_id = ${sqlStr(rp.canonicalId)} and ps2.source_id = ps.source_id`,
          `   );`,
          ``
        );
      }
    }

    // Phase 6: deletion_audit snapshot, one INSERT for the whole batch.
    const allDupIds = mergePairs.map((p) => p.dup.id);
    lines.push(
      `-- ─── Phase 6: archive every merged dup with a deletion_audit snapshot ──`,
      `insert into deletion_audit`,
      `  (tree_id, original_person_id, person_name,`,
      `   person_snapshot, relations_snapshot, photos_snapshot, deleted_by)`,
      `select p.tree_id, p.id, coalesce(p.name, ''), to_jsonb(p),`,
      `       coalesce((select jsonb_agg(to_jsonb(r)) from relations r`,
      `                  where r.person1_id = p.id or r.person2_id = p.id), '[]'::jsonb),`,
      `       '[]'::jsonb,`,
      `       ${sqlStr(JULIAN_UID)}`,
      `from persons p`,
      `where p.id in (${sqlIdList(allDupIds)});`,
      ``
    );

    // Phase 7: delete the merged dups.
    lines.push(
      `-- ─── Phase 7: delete the merged dups (relations cascade) ──────────────`,
      `delete from persons`,
      `where tree_id = ${sqlStr(TREE_ID)}`,
      `  and id in (${sqlIdList(allDupIds)});`,
      ``
    );

    // Closing assertions.
    const allCanonicalIds = mergePairs.map((p) => p.canonical.id);
    lines.push(
      `-- ─── Post-flight assertions ─────────────────────────────────────────────`,
      `do $$`,
      `declare n int;`,
      `begin`,
      `  select count(*) into n from persons where id in (${sqlIdList(allDupIds)});`,
      `  if n <> 0 then raise exception 'dup persons still present (%)', n; end if;`,
      ``,
      `  select count(*) into n from persons where id in (${sqlIdList(allCanonicalIds)});`,
      `  if n <> ${mergePairs.length} then raise exception 'canonical persons damaged (%/${mergePairs.length})', n; end if;`,
      ``,
      `  select count(*) into n from deletion_audit`,
      `   where original_person_id in (${sqlIdList(allDupIds)})`,
      `     and restored_at is null;`,
      `  if n <> ${mergePairs.length} then raise exception 'deletion_audit incomplete (%/${mergePairs.length})', n; end if;`,
      ``,
      `  select count(*) into n from change_log`,
      `   where actor_id = ${sqlStr(JULIAN_UID)}`,
      `     and created_at > now() - interval '10 minutes'`,
      `     and action = 'delete' and entity_type = 'person';`,
      `  if n <> ${mergePairs.length} then raise exception 'change_log delete rows missing (%/${mergePairs.length})', n; end if;`,
      `end $$;`,
      ``
    );
  } else {
    lines.push(`-- No pairs qualified for auto-merge; nothing to do.`, ``);
  }

  lines.push(`commit;`, ``);

  mkdirSync(path.dirname(sqlPath), { recursive: true });
  writeFileSync(sqlPath, lines.join("\n"), "utf8");
  console.log(`SQL written to: ${sqlPath} (NOT executed — review, then run by hand)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
