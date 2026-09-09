import {
  loadInsights,
  parseQuery,
  publicSnapshot,
  errorResponse,
} from "@/lib/insights/server";
export const dynamic = "force-dynamic";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params;
    const data = await loadInsights(treeId, parseQuery(new URL(req.url)));
    return Response.json(publicSnapshot(data.snapshot), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
