import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { isTreeMember } from "@/lib/auth/member-gate";
import { isModelStale } from "@/lib/ai/model3d";
import type { SupabaseClient } from "@supabase/supabase-js";

// Does this person have a 3D head — and if not, is one on the way?
// (Weerzien Phase E: the viewing tier's presence question, widened for
// the generation tier.)
//
// Answered through the USER client so person_models' RLS (member +
// person visible) is the whole authority — no spend, no provider, no
// service role. The overlay reads `url` alone (ready-only, unchanged
// since the viewing tier shipped); the drawer's generation section reads
// the rest to draw its status chip and drive its polling.
//
// GET ?personId=… → {
//   url: "/api/models/{path}" | null,        // ready only
//   status: "none"|"queued"|"processing"|"ready"|"failed",
//   error: string | null,
//   stale: boolean,       // queued/processing but the job stopped writing
//   previewUrl: string | null,
//   updatedAt: string | null,
// }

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
  const { data, error } = await user_db
    .from("person_models")
    .select("status, storage_path, preview_path, error, updated_at")
    .eq("tree_id", treeId)
    .eq("person_id", personId)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: "query_failed" }, { status: 500 });
  }
  const row = data as {
    status: string;
    storage_path: string;
    preview_path: string | null;
    error: string | null;
    updated_at: string | null;
  } | null;

  const ready = row?.status === "ready";
  return NextResponse.json({
    url: ready ? `/api/models/${row.storage_path}` : null,
    status: row?.status ?? "none",
    error: row?.error ?? null,
    stale: row ? isModelStale(row.status, row.updated_at) : false,
    previewUrl: ready && row.preview_path ? `/api/models/${row.preview_path}` : null,
    updatedAt: row?.updated_at ?? null,
  });
}
