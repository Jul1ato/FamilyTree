import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMembershipRole } from "@/lib/auth/membership-role";
import { PhotosWorkspace, type GalleryItem } from "@/components/photos/PhotosWorkspace";

export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<{ view?: string; page?: string; q?: string }>;
}) {
  const { treeId } = await params;
  const search = await searchParams;
  const portraits = search.view === "portraits";
  const page = Math.min(100000, Math.max(1, Number.parseInt(search.page ?? "1", 10) || 1));
  const q = (search.q ?? "").trim().slice(0, 100);
  const db = await createSupabaseServerClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user || !(await getMembershipRole(treeId, user.id))) notFound();
  // User-scoped queries retain membership and hidden-person RLS.
  let query = db.from(portraits ? "person_models" : "person_photos")
    .select(portraits ? "id, person_id, storage_path, preview_path, persons!inner(name)" : "id, person_id, storage_path, caption, date_taken, persons!inner(name)", { count: "exact" })
    .eq("tree_id", treeId);
  if (portraits) query = query.eq("status", "ready");
  if (q) query = query.ilike("persons.name", `%${q.replace(/[%_\\]/g, "\\$&")}%`);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * 48, page * 48 - 1);
  const items: GalleryItem[] = (data ?? []).map((value) => {
    const row = value as unknown as { id: string; person_id: string; storage_path: string; preview_path?: string | null; caption?: string; date_taken?: string; persons: { name: string } };
    return { id: row.id, personId: row.person_id, name: row.persons.name || "N.N.", src: `/api/${portraits ? "models" : "photos"}/${row.storage_path}`, preview: portraits ? (row.preview_path ? `/api/models/${row.preview_path}` : null) : `/api/photos/${row.storage_path}`, caption: row.caption || "", date: row.date_taken || "" };
  });
  return <PhotosWorkspace key={`${portraits}-${page}-${q}`} treeId={treeId} portraits={portraits} items={items} page={page} total={count ?? 0} query={q} failed={!!error} />;
}
