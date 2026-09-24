import "server-only";
import { getMembershipRole } from "@/lib/auth/membership-role";
import { getSessionUser } from "@/lib/supabase/session-user";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GalleryItem, PhotoLibrary } from "./types";

export async function readPhotoLibrary(treeId: string, portraits: boolean, page: number, search: string) {
  const { db, user } = await getSessionUser();
  if (!user) return { user, data: null, error: { code: "42501" }, readAt: Date.now() };
  const client = db as unknown as SupabaseClient;
  if (!portraits) {
    const { data, error } = await client.rpc("get_tree_photo_library", { p_tree: treeId, p_query: search, p_page: page });
    return { user, data: data as PhotoLibrary | null, error, readAt: Date.now() };
  }
  if (!(await getMembershipRole(treeId, user.id))) return { user, data: null, error: { code: "42501" }, readAt: Date.now() };
  // Keep hidden-inclusive data out of the generic browsing cache.
  let query = client.from("person_models").select("id,person_id,storage_path,preview_path,persons!inner(name,hidden)", { count: "exact" })
    .eq("tree_id", treeId).eq("status", "ready").eq("persons.hidden", false);
  if (search) query = query.ilike("persons.name", `%${search.replace(/[%_\\]/g, "\\$&")}%`);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 48, page * 48 - 1);
  const items: GalleryItem[] = (data ?? []).map(value => {
    const row = value as unknown as { id: string; person_id: string; storage_path: string; preview_path: string | null; persons: { name: string } };
    return { id: row.id, personId: row.person_id, name: row.persons.name || "N.N.", src: `/api/models/${row.storage_path}`, preview: row.preview_path ? `/api/models/${row.preview_path}` : null, caption: "", date: "" };
  });
  return { user, data: error ? null : { items, total: count ?? 0 }, error, readAt: Date.now() };
}
