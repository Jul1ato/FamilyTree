import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePlaceName } from "@/lib/db/place-resolver";
import type {
  ParseResult,
  Person,
  Relation,
  RelationType,
} from "@familytree/hzb-parser";

// Bulk upsert logic, mirroring apps/importer/src/seed.ts but adapted
// for in-process use during the web-upload flow. Deliberately NOT a
// cross-package import because the CLI package uses tsx and a different
// module graph — sharing via a shared package would add build steps
// that aren't worth the duplication. If this file drifts from the CLI
// version we have two tests that both import into a scratch tree and
// compare counts.

const BATCH = 500;

async function batched<T>(
  rows: T[],
  size: number,
  fn: (chunk: T[]) => Promise<void>
): Promise<void> {
  for (let i = 0; i < rows.length; i += size) {
    await fn(rows.slice(i, i + size));
  }
}

function genderFor(p: Person): "M" | "V" | "X" {
  if (p.gender === "M" || p.gender === "V") return p.gender;
  return "X";
}
function aliveFor(p: Person): boolean | null {
  if (p.alive === "J") return true;
  if (p.alive === "N") return false;
  return null;
}
function relationKindFor(
  t: RelationType
): "partner" | "parent_child" | "lives_with" | "other" {
  if (t === 1 || t === 2) return "partner";
  if (t === 3) return "parent_child";
  if (t === 9) return "lives_with";
  return "other";
}

export interface SeedReport {
  placesInserted: number;
  personsInserted: number;
  relationsInserted: number;
  relationsOrphaned: number;
  collapsedSymmetric: number;
}

export async function seedTreeFromParse(
  db: SupabaseClient,
  treeId: string,
  result: ParseResult
): Promise<SeedReport> {
  const report: SeedReport = {
    placesInserted: 0,
    personsInserted: 0,
    relationsInserted: 0,
    relationsOrphaned: 0,
    collapsedSymmetric: 0,
  };

  // ── places ────────────────────────────────────────────────────────
  //
  // PLAATSEN has no ID column, so places are keyed by name (see the
  // Place type in the parser). This path only runs on a fresh tree
  // created by the upload flow, so "insert everything we don't have"
  // reduces to "insert everything".
  {
    // Key and store the same normalized form the app uses, so an import
    // cannot seed a decomposed name that every later lookup — and the
    // (tree_id, name) unique index — treats as a different place. Keying
    // the map on the normalized name also collapses two source spellings
    // that differ only in composition, which would otherwise collide in
    // the insert.
    const byName = new Map<string, { tree_id: string; name: string }>();
    for (const p of result.places) {
      const name = normalizePlaceName(p.name ?? "");
      if (!name || byName.has(name)) continue;
      byName.set(name, { tree_id: treeId, name });
    }
    const rows = Array.from(byName.values());
    report.placesInserted = rows.length;
    await batched(rows, BATCH, async (chunk) => {
      const { error } = await db.from("places").insert(chunk);
      if (error) throw error;
    });
  }

  // ── persons ───────────────────────────────────────────────────────
  const personRows = result.persons.map((p) => ({
    tree_id: treeId,
    source_id: p.id,
    name: p.name,
    first_name: p.firstName,
    middle_name: p.middleName,
    surname: p.surname,
    nickname: p.nickname,
    gender: genderFor(p),
    birth_date: p.birth.decoded,
    birth_date_raw: p.birth.raw || null,
    death_date: p.death.decoded,
    death_date_raw: p.death.raw || null,
    alive: aliveFor(p),
    notes: p.notes,
    is_placeholder: p.isPlaceholder,
  }));
  report.personsInserted = personRows.length;
  await batched(personRows, BATCH, async (chunk) => {
    const { error } = await db
      .from("persons")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  // Fetch the id mapping back for the relations step.
  const personMap = await fetchPersonIdMap(db, treeId);

  // ── relations ─────────────────────────────────────────────────────
  const rawRows: Array<Record<string, unknown>> = [];
  for (const r of result.relations) {
    const p1 = personMap.get(r.person1);
    const p2 = personMap.get(r.person2);
    if (!p1 || !p2) {
      report.relationsOrphaned++;
      continue;
    }
    const kind = relationKindFor(r.type);
    let person1_id = p1;
    let person2_id = p2;
    if (kind === "partner" || kind === "lives_with") {
      if (person1_id > person2_id) {
        [person1_id, person2_id] = [person2_id, person1_id];
      }
    }
    rawRows.push({
      tree_id: treeId,
      source_id: r.id,
      person1_id,
      person2_id,
      kind,
      marriage_flag: r.marriage === "H",
      // Both columns, and the raw one is the load-bearing half.
      //
      // This wrote `marriage_date` alone, which the 0037 sync trigger then
      // overwrote on the same INSERT by re-deriving it from a NULL
      // `marriage_date_raw` — so every HZB import through the web upload
      // landed with no marriage dates at all. The CLI seeder writes both
      // (seed.ts:340-345) and never had the bug.
      marriage_date: r.period.decoded,
      marriage_date_raw: r.period.raw || null,
      notes: r.notes,
    });
  }

  const deduped = new Map<string, Record<string, unknown>>();
  for (const row of rawRows) {
    const k = `${row.person1_id}|${row.person2_id}|${row.kind}`;
    if (!deduped.has(k)) deduped.set(k, row);
  }
  const finalRows = Array.from(deduped.values());
  report.collapsedSymmetric = rawRows.length - finalRows.length;
  report.relationsInserted = finalRows.length;

  await batched(finalRows, BATCH, async (chunk) => {
    const { error } = await db
      .from("relations")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  return report;
}

async function fetchPersonIdMap(
  db: SupabaseClient,
  treeId: string
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from("persons")
      .select("id, source_id")
      .eq("tree_id", treeId)
      .not("source_id", "is", null)
      .order("source_id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const row of data) out.set(row.source_id as number, row.id as string);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}
