import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Authenticated read access to the private `person-models` bucket — the
// 3D head artifacts of Weerzien Phase E.
//
// A clone of /api/photos, deliberately: ModelStage holds a stable
// `/api/models/{treeId}/{personId}/{file}` URL, every request is
// authorized fresh, and the 302 target is a short-lived signed URL. The
// row lookup runs through the USER client so person_models' select
// policy (member + person visible) decides existence — an invisible
// person's model simply isn't there and this 404s. The service role only
// signs.
//
// One lookup matching either column: the artifact ZIP lives in
// storage_path, the generation pipeline's preview PNG in preview_path,
// and both are objects of the same row — same folder, same authority,
// same ready-only rule.

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_S = 3600;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  // Expected shape: {treeId}/{personId}/{filename}
  if (
    path.length !== 3 ||
    !/^[0-9a-f-]{36}$/i.test(path[0]) ||
    !/^[0-9a-f-]{36}$/i.test(path[1]) ||
    !/^[\w.-]+$/.test(path[2])
  ) {
    return NextResponse.json({ error: "invalid path" }, { status: 400 });
  }
  const [treeId] = path;
  const storagePath = path.join("/");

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

  // The row is the authority on who may see this object; the path CHECK
  // on person_models pins storage_path to the row's own folder, so a
  // match also proves the segments describe the row just authorized.
  const user_db = db as unknown as SupabaseClient;
  // Quoted values: the path holds dots and slashes, and PostgREST's
  // or-parser should never be left to guess where a value ends.
  const { data: row } = await user_db
    .from("person_models")
    .select("id, status")
    .eq("tree_id", treeId)
    .or(`storage_path.eq."${storagePath}",preview_path.eq."${storagePath}"`)
    .maybeSingle();
  if (!row || row.status !== "ready") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const sv = serviceSupabase();
  const { data, error } = await sv.storage
    .from("person-models")
    .createSignedUrl(storagePath, SIGNED_URL_TTL_S);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: {
      "Cache-Control": `private, max-age=${SIGNED_URL_TTL_S - 300}`,
    },
  });
}
