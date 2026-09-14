import { authorizedThumbnail } from "@/lib/media/authorized-thumbnail";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Authenticated read access to the private `record-scans` bucket.
//
// Same shape as /api/photos: the review panel holds a stable
// `/api/record-scans/{treeId}/{file}` URL, and every request is
// authorized fresh before 302-ing to a short-lived signed storage URL.
// The URL the client caches stays permanent while the permission check
// stays live — unlike an embedded signed URL, which goes stale, or a
// public bucket, which never checks.
//
// One segment fewer than the photo proxy, because a scan belongs to a
// tree rather than to a person: at upload time nobody knows yet who is on
// the page. Membership is therefore the whole gate, and the row lookup
// through the USER client is what proves this path belongs to a scan of
// the tree we just authorized — the CHECK on record_scans pins
// storage_path to its own {tree_id}/ folder.

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_S = 3600;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  // Expected shape: {treeId}/{filename}
  if (
    path.length !== 2 ||
    !/^[0-9a-f-]{36}$/i.test(path[0]) ||
    !/^[\w.-]+$/.test(path[1])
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
    const next = `/api/record-scans/${storagePath}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, req.nextUrl), {
      status: 302,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (!(await isTreeMember(treeId, user.id))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const { data: row } = await (db as unknown as SupabaseClient)
    .from("record_scans")
    .select("id,mime_type")
    .eq("tree_id", treeId)
    .eq("storage_path", storagePath)
    .maybeSingle();
  if (!row) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if(req.nextUrl.searchParams.get("thumbnail")==="1"){
    if(!["image/jpeg","image/png","image/webp"].includes(row.mime_type))return NextResponse.json({error:"not_an_image"},{status:400});
    const {data:revision,error}=await db.rpc("get_tree_read_revision",{p_tree_id:treeId});
    if(error||!revision?.scope)return NextResponse.json({error:"forbidden"},{status:403});
    try{
      const bytes=await authorizedThumbnail("record-scans",storagePath,user.id,revision.scope);
      return new NextResponse(bytes,{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, no-store"}});
    }catch{return NextResponse.json({error:"thumbnail_unavailable"},{status:503});}
  }

  const sv = serviceSupabase();
  const { data, error } = await sv.storage
    .from("record-scans")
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
