import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeTreePayload } from "@/lib/tree/fetch";
import type { TreePerson } from "@/lib/tree/types";

/** Read matching candidates through caller RLS, without relationships or avatars.
 * Explicit pagination avoids PostgREST's row ceiling truncating large families. */
export async function fetchReviewPersons(db: SupabaseClient, treeId: string): Promise<TreePerson[]> {
  const persons: TreePerson[] = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await db.from("persons")
      .select("id,name,gender,nickname,first_name,middle_name,surname,birth_date,death_date,alive,is_placeholder,hidden,updated_at,bp:places!persons_birth_place_id_fkey(name),dp:places!persons_death_place_id_fkey(name)")
      .eq("tree_id", treeId).eq("hidden", false).order("id").range(offset, offset + size - 1);
    if (error) throw error;
    const rows = data ?? [];
    persons.push(...normalizeTreePayload({ relations: [], persons: rows.map(row => ({
      ...row, avatar_path: null,
      birth_place_name: (row.bp as unknown as { name: string } | null)?.name ?? null,
      death_place_name: (row.dp as unknown as { name: string } | null)?.name ?? null,
    })) }).persons);
    if (rows.length < size) return persons;
  }
}
