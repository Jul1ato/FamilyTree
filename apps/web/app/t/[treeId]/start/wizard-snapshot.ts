import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY_WIZARD_SNAPSHOT, slotParents, type WizardPersonSnapshot, type WizardSnapshot } from "./wizard-types";

async function parentIdsOf(
  db: SupabaseClient,
  treeId: string,
  childId: string
): Promise<string[]> {
  const { data } = await db
    .from("relations")
    .select("person2_id")
    .eq("tree_id", treeId)
    .eq("kind", "parent_child")
    .eq("person1_id", childId);
  return ((data ?? []) as Array<{ person2_id: string }>).map((r) => r.person2_id);
}

/** Batch-fetch persons + their birth place names. Two round trips
 *  total regardless of how many ids are asked for, rather than a
 *  nested embed — persons has two place FKs (birth and death), which
 *  makes PostgREST's embed syntax ambiguous without naming the
 *  constraint, and this reads just as easily. */
async function fetchPersons(
  db: SupabaseClient,
  ids: string[]
): Promise<Map<string, WizardPersonSnapshot>> {
  const map = new Map<string, WizardPersonSnapshot>();
  if (ids.length === 0) return map;

  const { data: rows } = await db
    .from("persons")
    .select("id, first_name, surname, gender, birth_date_raw, death_date_raw, alive, birth_place_id")
    .in("id", ids);
  const personRows = (rows ?? []) as Array<{
    id: string;
    first_name: string | null;
    surname: string | null;
    gender: "M" | "V" | "X" | null;
    birth_date_raw: string | null;
    death_date_raw: string | null;
    alive: boolean | null;
    birth_place_id: string | null;
  }>;

  const placeIds = [...new Set(personRows.map((r) => r.birth_place_id).filter((id): id is string => !!id))];
  const placeNameById = new Map<string, string>();
  if (placeIds.length > 0) {
    const { data: places } = await db.from("places").select("id, name").in("id", placeIds);
    for (const p of (places ?? []) as Array<{ id: string; name: string | null }>) {
      placeNameById.set(p.id, p.name ?? "");
    }
  }

  for (const r of personRows) {
    map.set(r.id, {
      id: r.id,
      firstName: r.first_name ?? "",
      surname: r.surname ?? "",
      gender: r.gender ?? "X",
      birthDateRaw: r.birth_date_raw ?? "",
      deathDateRaw: r.death_date_raw ?? "",
      alive: r.alive,
      birthPlace: r.birth_place_id ? (placeNameById.get(r.birth_place_id) ?? "") : "",
    });
  }
  return map;
}

/**
 * The wizard's view of the tree: the home person, their parents, and
 * their grandparents, slotted by gender. Three round trips deep — root,
 * then its parents, then the parents' parents — because each level's
 * query depends on who the previous level turned out to be.
 */
export async function fetchWizardSnapshot(
  db: SupabaseClient,
  treeId: string
): Promise<WizardSnapshot> {
  const { data: tree } = await db
    .from("trees")
    .select("home_person_id")
    .eq("id", treeId)
    .maybeSingle();
  const homePersonId = (tree as { home_person_id: string | null } | null)?.home_person_id ?? null;
  if (!homePersonId) return EMPTY_WIZARD_SNAPSHOT;

  const rootParentIds = await parentIdsOf(db, treeId, homePersonId);
  const firstBatch = await fetchPersons(db, [homePersonId, ...rootParentIds]);
  const root = firstBatch.get(homePersonId) ?? null;
  if (!root) return EMPTY_WIZARD_SNAPSHOT;

  const { father, mother } = slotParents(
    rootParentIds.map((id) => firstBatch.get(id)).filter((p): p is WizardPersonSnapshot => !!p)
  );

  const [paternalIds, maternalIds] = await Promise.all([
    father ? parentIdsOf(db, treeId, father.id) : Promise.resolve([]),
    mother ? parentIdsOf(db, treeId, mother.id) : Promise.resolve([]),
  ]);
  const secondBatch = await fetchPersons(db, [...paternalIds, ...maternalIds]);
  const paternal = slotParents(
    paternalIds.map((id) => secondBatch.get(id)).filter((p): p is WizardPersonSnapshot => !!p)
  );
  const maternal = slotParents(
    maternalIds.map((id) => secondBatch.get(id)).filter((p): p is WizardPersonSnapshot => !!p)
  );

  return {
    root,
    father,
    mother,
    paternalGrandfather: paternal.father,
    paternalGrandmother: paternal.mother,
    maternalGrandfather: maternal.father,
    maternalGrandmother: maternal.mother,
  };
}
