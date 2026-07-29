import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { limitByIp, personReadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { SupabaseClient } from "@supabase/supabase-js";

// Lazy-loader for fields omitted from the slim tree payload: notes and
// the raw Haza date encodings used only by the drawer's edit form.
//
// RLS on persons (is_tree_member) gates visibility — calling the RPC
// under the user's session returns null for non-members and the
// handler maps that to 404.
//
// Edge runtime matches the payload route — both are tight RPC calls
// behind session cookies, and edge gives ~10-50ms cold-start vs Node's
// ~200-500ms. Response is a single person's details (<1KB), well under
// any edge limits.

export const runtime = "edge";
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
  // Middleware skips updateSession() for this route; refresh in-route
  // only if the token is actually near-expiry. Keeps the happy-path
  // fast while covering drawer opens after hour-plus idle sessions.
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
  }).rpc("get_person_details", { p_person_id: personId });

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
  if (!data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  return NextResponse.json(data);
}
