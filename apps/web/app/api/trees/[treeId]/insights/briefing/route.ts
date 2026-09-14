import { resolveLocale } from "@/lib/i18n/locales";
import { insightStage } from "@/lib/insights/telemetry";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import type { NextRequest } from "next/server";
import { querySchema } from "@/lib/insights/types";
import {
  loadInsights,
  errorResponse,
  InsightsError,
} from "@/lib/insights/server";
import { briefingKey, createBriefing } from "@/lib/insights/ai";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> },
) {
  const rejected = rejectCrossSite(req);
  if (rejected) return rejected;
  const body = await readJsonCapped<{ query?: unknown; locale?: unknown }>(
    req,
    16384,
  );
  if (!body.ok) return body.response;
  try {
    const parsed = querySchema.safeParse(body.data.query ?? {});
    if (!parsed.success) throw new InsightsError(400, "invalid_query");
    const { treeId } = await params,
      data = await loadInsights(treeId, parsed.data),
      locale = resolveLocale(body.data.locale);
    const key = briefingKey(
      data.userId,
      treeId,
      data.payload,
      data.events,
      parsed.data,
      locale,
      data.snapshot.asOf,
    );
    return Response.json(
      await insightStage("ai", () =>
        createBriefing(key, data.userId, data.snapshot),
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
