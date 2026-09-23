import { PhotosLoader } from "@/components/photos/PhotosLoader";
import { readPhotoLibrary } from "@/lib/photos/server";
import { notFound } from "next/navigation";
export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<{ view?: string; page?: string; q?: string }>;
}) {
  const { treeId } = await params, search = await searchParams;
  const portraits = search.view === "portraits";
  const page = Math.min(100000, Math.max(1, Number.parseInt(search.page ?? "1", 10) || 1));
  const query = (search.q ?? "").trim().slice(0, 100);
  const result = await readPhotoLibrary(treeId, portraits, page, query);
  if (!result.user || result.error?.code === "42501") notFound();
  return <PhotosLoader key={`${portraits}-${page}-${query}`} treeId={treeId} portraits={portraits} page={page} query={query}
    bootstrap={{ userId: result.user.id, readAt: result.readAt, data: result.data }} />;
}
