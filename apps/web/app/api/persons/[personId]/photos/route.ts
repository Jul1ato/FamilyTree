import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { limitByIp, personReadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import type { SupabaseClient } from "@supabase/supabase-js";

// Lazy-load endpoint for the drawer's Photos section. Mirrors
// /api/persons/[personId]/events and /medical — kept out of the tree
// payload so the cached payload doesn't grow by a row per photo per
// person, and so neighbor prefetch doesn't pay for galleries nobody
// opened.
//
// RLS on person_photos (membership + medical_person_visible) gates
// visibility — a non-member, or anyone who can't see a hidden person,
// gets an empty array from the RPC, surfaced here as [].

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
  }).rpc("get_person_photos", { p_person_id: personId });

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }

  return NextResponse.json({ photos: data ?? [] });
}
