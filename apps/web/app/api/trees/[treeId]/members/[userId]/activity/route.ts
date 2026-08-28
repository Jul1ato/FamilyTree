import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { memberActivityRateLimit } from "@/lib/ratelimit";
import type { ActivityDay } from "@/lib/members/activity";

// A member's per-day change counts, for the contribution grid.
//
// Fetched from the client rather than rendered with the page for one
// reason: the buckets are calendar days, and only the browser knows
// which calendar. The server has the reader's language (a cookie) but
// never their timezone, which is why the History feed's own period
// filter is a rolling 24 hours instead of "today" — a heatmap has no
// such escape, so the timezone travels with the request and Postgres
// does the bucketing where it knows the DST history.
//
// The RPC carries the same three gates as the feed itself (member,
// medical, both hidden endpoints), so a day count can never reveal that
// someone touched a record the reader is not allowed to see.

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** IANA zone names: letters, digits and the few punctuation marks they
 *  use. Postgres re-checks the name against pg_timezone_names and falls
 *  back to UTC, so this is only about refusing obvious junk early. */
const TZ_RE = /^[A-Za-z0-9+_\-/]{1,64}$/;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string; userId: string }> }
) {
  const { treeId, userId } = await params;
  if (!UUID_RE.test(treeId) || !UUID_RE.test(userId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const url = new URL(req.url);
  const tz = url.searchParams.get("tz") ?? "UTC";
  if (!TZ_RE.test(tz)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const fromRaw = url.searchParams.get("from");
  if (fromRaw !== null && Number.isNaN(Date.parse(fromRaw))) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  await ensureFreshSession(db);
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) {
    return NextResponse.json({ error: "not_signed_in" }, { status: 401 });
  }

  const { success } = await memberActivityRateLimit.limit(session.user.id);
  if (!success) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { data, error } = await db.rpc("member_activity_days", {
    p_tree_id: treeId,
    p_actor: userId,
    p_from: fromRaw,
    p_tz: tz,
  });
  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: "unknown" }, { status: 500 });
  }

  const days: ActivityDay[] = (
    (data ?? []) as Array<{ day: string; change_count: number }>
  ).map((r) => ({ day: r.day, count: Number(r.change_count) }));

  return NextResponse.json({ days });
}
