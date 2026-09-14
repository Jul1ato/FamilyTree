import {PhotosLoader} from "@/components/photos/PhotosLoader";

export default async function PhotosPage({ params, searchParams }: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<{ view?: string; page?: string; q?: string }>;
}) {
  const { treeId } = await params;
  const search = await searchParams;
  const portraits = search.view === "portraits";
  const page = Math.min(100000, Math.max(1, Number.parseInt(search.page ?? "1", 10) || 1));
  const q = (search.q ?? "").trim().slice(0, 100);
  return <PhotosLoader key={`${portraits}-${page}-${q}`} treeId={treeId} portraits={portraits} page={page} query={q}/>;
}
