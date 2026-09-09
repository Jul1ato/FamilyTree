import { deliverCollaboration } from "@/lib/collaboration/delivery";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import {
  collaborationReadRateLimit,
  collaborationWriteRateLimit,
} from "@/lib/ratelimit";
import logger from "@/lib/logger";
const readActions = new Set([
  "enabled",
  "summaries",
  "members",
  "following",
  "inbox",
  "person",
  "discussion",
  "receipt",
]);
const schema = z.object({
  action: z.enum([
    "enabled",
    "summaries",
    "members",
    "following",
    "inbox",
    "person",
    "discussion",
    "receipt",
    "open",
    "follow",
    "read",
    "readAll",
    "group",
    "post",
    "explain",
    "editPost",
    "removePost",
    "resolve",
    "subscribe",
  ]),
  data: z.record(z.string(), z.unknown()).default({}),
});
export const dynamic = "force-dynamic";
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> },
) {
  const csrf = rejectCrossSite(req);
  if (csrf) return csrf;
  const { treeId } = await params;
  if (!z.string().uuid().safeParse(treeId).success)
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  const raw = await readJsonCapped<unknown>(req);
  if (!raw.ok) return raw.response;
  const body = schema.safeParse(raw.data);
  if (!body.success)
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  const db = await createSupabaseServerClient();
  await ensureFreshSession(db);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const limiter = readActions.has(body.data.action)
    ? collaborationReadRateLimit
    : collaborationWriteRateLimit;
  if (!(await limiter.limit(user.id)).success)
    return NextResponse.json(
      { error: "rateLimited" },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  const { data, error } = await db.rpc("collaboration_api", {
    p_tree: treeId,
    p_action: body.data.action,
    p_data: body.data.data,
  });
  if (error) {
    const status =
      error.code === "42501"
        ? 403
        : ["22023", "22P02", "23505", "23514", "22007"].includes(error.code)
          ? 400
          : 500;
    logger.warn(
      { treeId, action: body.data.action, code: error.code },
      "collaboration request failed",
    );
    return NextResponse.json(
      { error: status === 403 ? "unavailable" : "error" },
      { status },
    );
  }
  if (["post", "explain", "group", "inbox"].includes(body.data.action))
    await deliverCollaboration(treeId);
  if (body.data.action === "inbox") {
    const refreshed = await db.rpc("collaboration_api", {
      p_tree: treeId,
      p_action: "inbox",
      p_data: body.data.data,
    });
    if (refreshed.error) {
      logger.warn(
        { treeId, code: refreshed.error.code },
        "collaboration inbox refresh failed",
      );
      return NextResponse.json(
        { error: "unavailable" },
        { status: refreshed.error.code === "42501" ? 403 : 500 },
      );
    }
    return NextResponse.json(refreshed.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return NextResponse.json(data, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
