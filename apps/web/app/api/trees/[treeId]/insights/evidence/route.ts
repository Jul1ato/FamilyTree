import {withInsightTimings} from "@/lib/insights/telemetry";
import {
  loadInsights,
  parseQuery,
  evidence,
  errorResponse,
  InsightsError,
} from "@/lib/insights/server";
export const dynamic = "force-dynamic";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  return withInsightTimings(async()=>{
  try {
    const { treeId } = await params;
    const url = new URL(req.url),
      page = Number(url.searchParams.get("page") ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > 100000)
      throw new InsightsError(400, "invalid_page");
    const data = await loadInsights(treeId, parseQuery(url), url.searchParams.get("snapshotVersion") ?? undefined);
    return Response.json(
      evidence(
        data.snapshot,
        data.payload,
        url.searchParams.get("metric") ?? "",
        url.searchParams.get("bucket"),
        url.searchParams.get("comparison") === "true",
        page,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
  });
}
