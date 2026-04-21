import { SupabaseClient } from "@supabase/supabase-js";
import {
  ParseResult,
  Person,
  Relation,
  RelationType,
} from "@familytree/hzb-parser";

// ─── Helpers ──────────────────────────────────────────────────────────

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

function relationKindFor(t: RelationType): "partner" | "parent_child" | "lives_with" | "other" {
  if (t === 1 || t === 2) return "partner";
  if (t === 3) return "parent_child";
  if (t === 9) return "lives_with";
  return "other";
}

// ─── Tree lookup/create ───────────────────────────────────────────────

export async function upsertTree(
  db: SupabaseClient,
  name: string,
  ownerEmail: string
): Promise<{ treeId: string; ownerId: string }> {
  // Look up the auth user by email via the admin API.
  const { data: userList, error: listErr } =
    await db.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listErr) throw listErr;
  const user = userList.users.find(
    (u) => u.email?.toLowerCase() === ownerEmail.toLowerCase()
  );
  if (!user) {
    throw new Error(
      `No auth user found with email ${ownerEmail}. Create it in Supabase → Authentication → Users first.`
    );
  }

  // Re-use an existing tree with this name+owner if any (makes re-runs
  // idempotent); otherwise create.
  const { data: existing, error: selErr } = await db
    .from("trees")
    .select("id")
    .eq("owner_id", user.id)
    .eq("name", name)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return { treeId: existing.id, ownerId: user.id };

  const { data: created, error: insErr } = await db
    .from("trees")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();
  if (insErr) throw insErr;
  return { treeId: created!.id, ownerId: user.id };
}

// ─── Places ───────────────────────────────────────────────────────────

// The parser's Place list is the PLAATSEN table. Person birth/death place
// strings in the data are already names, not FKs, so we don't actually
// need to link persons → places by ID for the initial import — storing
// birth/death as a name string is good enough for M3. We still seed the
// places table for later use by the editor autocomplete.

export async function upsertPlaces(
  db: SupabaseClient,
  treeId: string,
  result: ParseResult
): Promise<void> {
  // The PLAATSEN table can contain duplicate IDs in the source. Postgres
  // upsert refuses to touch the same conflict key twice in one statement,
  // so we dedupe by source_id and keep the first occurrence with a name.
  const bySource = new Map<number, { tree_id: string; source_id: number; name: string }>();
  for (const p of result.places) {
    if (!p.name) continue;
    if (!bySource.has(p.id)) {
      bySource.set(p.id, { tree_id: treeId, source_id: p.id, name: p.name });
    }
  }
  const rows = Array.from(bySource.values());
  console.log(`places: upserting ${rows.length}...`);
  await batched(rows, BATCH, async (chunk) => {
    const { error } = await db
      .from("places")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });
}

// ─── Persons ──────────────────────────────────────────────────────────

export async function upsertPersons(
  db: SupabaseClient,
  treeId: string,
  persons: Person[]
): Promise<Map<number, string>> {
  console.log(`persons: upserting ${persons.length}...`);
  const rows = persons.map((p) => ({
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

  await batched(rows, BATCH, async (chunk) => {
    const { error } = await db
      .from("persons")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  // Fetch back the id mapping (source_id → uuid) so we can rewrite
  // relation FKs. With ~13k rows we page through.
  return await fetchPersonIdMap(db, treeId);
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

// ─── Relations ────────────────────────────────────────────────────────

export async function upsertRelations(
  db: SupabaseClient,
  treeId: string,
  relations: Relation[],
  personMap: Map<number, string>
): Promise<{ inserted: number; skipped: number }> {
  const rows: Array<Record<string, unknown>> = [];
  let skipped = 0;

  for (const r of relations) {
    const p1 = personMap.get(r.person1);
    const p2 = personMap.get(r.person2);
    if (!p1 || !p2) {
      skipped++;
      continue;
    }
    const kind = relationKindFor(r.type);
    // Canonicalize symmetric pairs so person1_id < person2_id — matches
    // the CHECK constraint we put on the table. Also prevents two rows
    // for the same partnership with flipped p1/p2 slipping past the
    // UNIQUE index.
    let person1_id = p1;
    let person2_id = p2;
    if (kind === "partner" || kind === "lives_with") {
      if (person1_id > person2_id) {
        [person1_id, person2_id] = [person2_id, person1_id];
      }
    }
    rows.push({
      tree_id: treeId,
      source_id: r.id,
      person1_id,
      person2_id,
      kind,
      marriage_flag: r.marriage === "H",
      marriage_date: r.period.decoded,
      notes: "",
    });
  }

  // Dedupe within the batch by (tree_id, p1, p2, kind) — canonicalizing
  // symmetric kinds above can cause two source rows to collapse to one.
  const deduped = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const k = `${row.person1_id}|${row.person2_id}|${row.kind}`;
    if (!deduped.has(k)) deduped.set(k, row);
  }
  const finalRows = Array.from(deduped.values());

  console.log(
    `relations: upserting ${finalRows.length} (skipped ${skipped} orphans, collapsed ${rows.length - finalRows.length} symmetric dupes)...`
  );

  await batched(finalRows, BATCH, async (chunk) => {
    const { error } = await db
      .from("relations")
      .upsert(chunk, { onConflict: "tree_id,source_id" });
    if (error) throw error;
  });

  return { inserted: finalRows.length, skipped };
}
