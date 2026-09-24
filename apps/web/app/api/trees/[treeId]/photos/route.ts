import { readPhotoLibrary } from "@/lib/photos/server";
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ treeId: string }> }) {
  const { treeId } = await params, search = new URL(req.url).searchParams;
  const portraits = search.get("view") === "portraits";
  const page = Math.min(100000, Math.max(1, Number.parseInt(search.get("page") ?? "1", 10) || 1));
  const query = (search.get("q") ?? "").trim().slice(0, 100);
  const result = await readPhotoLibrary(treeId, portraits, page, query);
  if (!result.user || result.error?.code === "42501") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.error) return Response.json({ error: "query_failed" }, { status: 500 });
  return Response.json(result.data, { headers: { "Cache-Control": "private, no-store" } });
}
