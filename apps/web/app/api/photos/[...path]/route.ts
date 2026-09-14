import sharp from "sharp";
import { unstable_cache } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Authenticated read access to the private `person-photos` bucket.
//
// Same shape as /api/avatars: the gallery holds stable
// `/api/photos/{treeId}/{personId}/{file}` URLs, and each request is
// authorized fresh before 302-ing to a short-lived signed storage URL.
// That keeps the URL the client caches permanent while the permission
// check stays live — the opposite of embedding signed URLs, which go
// stale, and of a public bucket, which never checks at all.
//
// Unlike avatars, membership alone is not enough. A hidden person's
// photos must be invisible to members who cannot see the person, so the
// row is looked up through the USER client: person_photos' select policy
// carries the medical_person_visible() conjunct, so an invisible photo
// simply isn't there and this 404s. Only after that does the service
// role get involved, and only to sign the URL.

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_S = 3600;

export async function GET(
  req: NextRequest,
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

  // The row is the authority on who may see this object. A CHECK on
  // person_photos pins storage_path to the row's own
  // {tree_id}/{person_id}/ folder, so a match here also proves the path
  // segments above describe the row we just authorized.
  const user_db = db as unknown as SupabaseClient;
  const { data: row } = await user_db
    .from("person_photos")
    .select("id")
    .eq("tree_id", treeId)
    .eq("storage_path", storagePath)
    .maybeSingle();

  // Second lookup, only on a miss: colourised derivatives (0068) live in
  // person_photos.color_path rather than in a row of their own, so an
  // exact storage_path match cannot find them and every "In kleur" image
  // would 404.
  //
  // Deliberately two queries rather than one .or(): PostgREST's or()
  // takes a filter string, which couples this route to that syntax for
  // no gain — the extra round trip happens only for derivative requests,
  // and the browser caches the 302 for 55 minutes either way.
  //
  // Same client, so the same select policy applies: color_path carries
  // its own folder-scoped CHECK, so a matching row still proves the path
  // belongs to the person the caller was just authorized against.
  let found = !!row;
  if (!found) {
    const { data: derivative } = await user_db
      .from("person_photos")
      .select("id")
      .eq("tree_id", treeId)
      .eq("color_path", storagePath)
      .maybeSingle();
    found = !!derivative;
  }
  if (!found) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if(req.nextUrl.searchParams.get('thumbnail')==='1'){
    const {data:revision,error:revisionError}=await db.rpc('get_tree_read_revision',{p_tree_id:treeId});
    if(revisionError||!revision?.scope)return NextResponse.json({error:'forbidden'},{status:403});
    try{
      const encoded=await unstable_cache(async()=>{
        const {data,error}=await serviceSupabase().storage.from("person-photos").createSignedUrl(storagePath,SIGNED_URL_TTL_S);
        if(error || !data?.signedUrl) throw new Error('image_unavailable');
        const original=await fetch(data.signedUrl,{signal:AbortSignal.timeout(15000),cache:'no-store'});
        if(!original.ok)throw new Error('image_unavailable');
        const bytes=await original.arrayBuffer();
        return (await sharp(Buffer.from(bytes),{limitInputPixels:40_000_000}).rotate().resize({width:512,height:384,fit:'inside',withoutEnlargement:true}).jpeg({quality:78}).toBuffer()).toString('base64');
      },['photo-thumbnail-v1',user.id,revision.scope,storagePath],{revalidate:300})();
      return new NextResponse(new Uint8Array(Buffer.from(encoded,'base64')),{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store'}});
    }catch{return NextResponse.json({error:'thumbnail_unavailable'},{status:503});}
  }
  const sv = serviceSupabase();
  const { data, error } = await sv.storage
    .from("person-photos")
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
