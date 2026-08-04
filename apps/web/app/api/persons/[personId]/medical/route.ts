import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { limitByIp, personReadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { needsMfaChallenge } from "@/lib/auth/mfa-routing-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Lazy-load endpoint for the drawer's Medical Conditions section.
// Mirrors /api/persons/[personId]/events — kept separate from the base
// person endpoint so the drawer doesn't pay for medical rows on every
// open (including neighbor prefetch).
//
// RLS on medical_conditions (is_tree_member) gates visibility —
// non-members get an empty array from the RPC, surfaced here as [].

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

  // Every other person sub-route carries this block; this one was missed.
  // It matters more here than next door: an unlimited endpoint that
  // answers "does this person have medical rows" one uuid at a time is a
  // free enumeration tool for anyone holding a member session.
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

  // 0051 makes Postgres refuse medical rows to a session that hasn't used
  // its second factor — and RLS filtering is not an error, so without
  // this the RPC returns `[]` and the drawer renders an EMPTY medical
  // section. 0049's own notes call that "the single most alarming way
  // this feature can fail": the data looks deleted. Say what actually
  // happened instead.
  //
  // Run alongside the query rather than in front of it. This route fires
  // on every drawer open, and needsMfaChallenge answers from the signed
  // aal2 claim with no network call at all for an enrolled session; when
  // it does have to ask Postgres, that RPC rides in parallel with the one
  // below, so the added wall-clock is ~0. The data is safe either way —
  // an un-elevated session's RPC comes back empty by policy.
  //
  // Accounts with no factor pass straight through, exactly as before.
  const [gate, { data, error }] = await Promise.all([
    needsMfaChallenge(db as unknown as SupabaseClient, session?.access_token),
    (db as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
    }).rpc("get_person_medical_conditions", { p_person_id: personId }),
  ]);

  if (gate.challenge) {
    return NextResponse.json(
      { error: "mfa_required" },
      { status: 403, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }

  return NextResponse.json({ conditions: data ?? [] });
}
