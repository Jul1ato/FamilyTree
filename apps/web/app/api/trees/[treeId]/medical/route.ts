import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { needsMfaChallenge } from "@/lib/auth/mfa-routing-gate";

// Tree-wide fetch for the ancestor health report — one round-trip for
// every condition in the tree, filtered client-side against the
// ancestor set built from the (already-loaded) tree payload.
//
// RLS on medical_conditions (is_tree_member) gates visibility —
// non-members get an empty array from the RPC, surfaced here as [].

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;

  if (!/^[0-9a-f-]{36}$/i.test(treeId)) {
    return NextResponse.json({ error: "invalid tree id" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { session },
  } = await (db as unknown as SupabaseClient).auth.getSession();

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
    }).rpc("get_tree_medical_conditions", { p_tree_id: treeId }),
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
