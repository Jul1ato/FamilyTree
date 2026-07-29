import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";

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

  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_tree_medical_conditions", { p_tree_id: treeId });

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }

  return NextResponse.json({ conditions: data ?? [] });
}
