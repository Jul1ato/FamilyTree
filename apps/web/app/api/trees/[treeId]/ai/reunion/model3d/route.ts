import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { isTreeMember } from "@/lib/auth/member-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Does this person have a 3D head? (Weerzien Phase E, viewing tier.)
//
// One question, answered through the USER client so person_models' RLS
// (member + person visible) is the whole authority — no spend, no
// provider, no service role. The overlay asks it once when a tree in
// model3d mode opens a reunion; a person without a model simply answers
// null and the ladder stays on the photograph.
//
// GET ?personId=… → { url: "/api/models/{path}" | null }

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  const personId = req.nextUrl.searchParams.get("personId") ?? "";
  if (
    !/^[0-9a-f-]{36}$/i.test(treeId) ||
    !/^[0-9a-f-]{36}$/i.test(personId)
  ) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!(await isTreeMember(treeId, user.id))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const user_db = db as unknown as SupabaseClient;
  const { data: row } = await user_db
    .from("person_models")
    .select("status, storage_path")
    .eq("tree_id", treeId)
    .eq("person_id", personId)
    .maybeSingle();

  const url =
    row && row.status === "ready" ? `/api/models/${row.storage_path}` : null;
  return NextResponse.json({ url });
}
