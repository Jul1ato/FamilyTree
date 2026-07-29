import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { limitByIp, personReadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { SupabaseClient } from "@supabase/supabase-js";

// Lazy-load endpoint for the drawer's Life Events timeline. Separate
// from /api/persons/[personId] (which ships notes + raw dates) because
// the events array can be dozens of rows per person, and the existing
// endpoint runs on every drawer open including neighbor prefetch —
// we'd inflate prefetch traffic by an order of magnitude.
//
// RLS on life_events (is_tree_member) gates visibility — non-members
// get an empty array from the RPC, which we surface as [].

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ personId: string }> }
) {
  const { personId } = await params;

  if (!/^[0-9a-f-]{36}$/i.test(personId)) {
    return NextResponse.json({ error: "invalid person id" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);

  const {
    data: { session },
  } = await (db as unknown as SupabaseClient).auth.getSession();
  const rlKey = session?.user.id ?? null;
  const { success: rlOk } = rlKey
    ? await personReadRateLimit.limit(rlKey)
    : await limitByIp(personReadRateLimit, getClientIp(req.headers));
  if (!rlOk) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_person_events", { p_person_id: personId });

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }

  return NextResponse.json({ events: data ?? [] });
}
