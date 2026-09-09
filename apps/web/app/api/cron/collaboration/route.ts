import { NextResponse, type NextRequest } from "next/server";
import { cronSecretOk } from "@/lib/digest/cron-auth";
import { serviceSupabase } from "@/lib/supabase/service";
import logger from "@/lib/logger";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret)
    return NextResponse.json({ error: "cron_not_configured" }, { status: 500 });
  if (!cronSecretOk(req.headers.get("authorization"), secret))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = serviceSupabase();
  const { data, error } = await db.rpc("collaboration_deliver", {
    p_limit: 1000,
  });
  if (error) {
    logger.error({ code: error.code }, "collaboration delivery failed");
    return NextResponse.json({ error: "delivery_failed" }, { status: 500 });
  }
  const { count, error: pendingError } = await db
    .from("collaboration_events")
    .select("id", { count: "exact", head: true })
    .is("delivered_at", null);
  logger.info(
    { delivered: data, pending: pendingError ? null : count },
    "collaboration delivery completed",
  );
  return NextResponse.json({
    delivered: data,
    pending: pendingError ? null : count,
  });
}
