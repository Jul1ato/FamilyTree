import {withInsightTimings} from "@/lib/insights/telemetry";
import {
  loadInsightsStatistics,
  parseQuery,
  errorResponse,
} from "@/lib/insights/server";
export const dynamic = "force-dynamic";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  return withInsightTimings(async()=>{
  try {
    const { treeId } = await params;
    const data = await loadInsightsStatistics(treeId, parseQuery(new URL(req.url)));
    return Response.json(data.snapshot, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
  });
}
