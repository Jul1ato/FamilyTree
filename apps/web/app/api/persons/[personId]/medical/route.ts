import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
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
  _req: NextRequest,
  { params }: { params: Promise<{ personId: string }> }
) {
  const { personId } = await params;

  if (!/^[0-9a-f-]{36}$/i.test(personId)) {
    return NextResponse.json({ error: "invalid person id" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);

  const { data, error } = await (db as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("get_person_medical_conditions", { p_person_id: personId });

  if (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }

  return NextResponse.json({ conditions: data ?? [] });
}
