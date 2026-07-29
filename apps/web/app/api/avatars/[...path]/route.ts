import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import type { SupabaseClient } from "@supabase/supabase-js";

// Authenticated avatar access for the (private) person-avatars bucket.
//
// The tree payload embeds stable `/api/avatars/{treeId}/{personId}/{file}`
// URLs that survive IndexedDB caching indefinitely; this route checks the
// caller's membership on every request and 302-redirects to a short-lived
// signed storage URL. Auth is therefore enforced per request while the
// URL clients hold never expires — unlike embedding signed URLs directly
// in the cached payload.
//
// Cache-Control on the redirect lets the browser reuse it (and the image
// it resolves to) for ~55min without re-hitting us per render.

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

  const sv = serviceSupabase();
  const { data, error } = await sv.storage
    .from("person-avatars")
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
