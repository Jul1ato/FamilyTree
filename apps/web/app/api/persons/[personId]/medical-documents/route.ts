import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { limitByIp, personReadRateLimit } from "@/lib/ratelimit";
import { getClientIp } from "@/lib/request-ip";
import { needsMfaChallenge } from "@/lib/auth/mfa-routing-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Lazy-load endpoint for the document list inside the drawer's Medical
// section. Same shape as /photos and /medical next door.
//
// No permission check here beyond RLS, and none is needed: the RPC is
// security invoker over medical_documents, whose select policy is
// can_manage_privacy + medical_person_visible. An editor, a viewer, a
// non-member and an owner looking at a person with no attachments all get
// exactly the same answer — an empty array — so this endpoint cannot be
// used to ask whether documents exist.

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
    }).rpc("get_person_medical_documents", { p_person_id: personId }),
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

  return NextResponse.json(
    { documents: data ?? [] },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
