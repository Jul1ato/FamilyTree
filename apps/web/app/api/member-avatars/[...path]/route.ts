import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";

// Authenticated read for the private member-avatars bucket.
//
// Same shape as /api/avatars for person photos: the app embeds a stable
// `/api/member-avatars/{userId}/{file}` URL that never expires, and this
// route re-checks authorization on every request before 302-ing to a
// short-lived signed storage URL. The alternative — signed URLs baked
// into the page — either expire in the reader's face or outlive their
// welcome in a bookmark.
//
// Authorization is "do you share a tree with this person". A member's
// face is not public: it is visible to their family, which is exactly
// the set of people who can already see their name in the roster and
// their edits in the feed.

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_S = 3600;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  // Expected shape: {userId}/{filename}
  if (
    path.length !== 2 ||
    !/^[0-9a-f-]{36}$/i.test(path[0]) ||
    !/^[\w.-]+$/.test(path[1])
  ) {
    return NextResponse.json({ error: "invalid path" }, { status: 400 });
  }
  const [ownerId] = path;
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

  if (user.id !== ownerId && !(await sharesATree(user.id, ownerId))) {
    // 404 rather than 403: whether this person exists at all is not
    // something a stranger gets to learn from the status code.
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const sv = serviceSupabase();
  const { data, error } = await sv.storage
    .from("member-avatars")
    .createSignedUrl(storagePath, SIGNED_URL_TTL_S);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: {
      // Just under the signed URL's own lifetime, so a cached redirect
      // never outlives the URL it points at.
      "Cache-Control": "private, max-age=3300",
    },
  });
}

/**
 * Two people share a tree when one membership row for each lands on the
 * same tree_id. Read with the service role because `memberships` returns
 * only your own rows under RLS (0003) — the check itself is the whole
 * authorization, so it cannot be delegated to the policy.
 */
async function sharesATree(viewerId: string, ownerId: string): Promise<boolean> {
  const sv = serviceSupabase();
  const [{ data: mine }, { data: theirs }] = await Promise.all([
    sv.from("memberships").select("tree_id").eq("user_id", viewerId),
    sv.from("memberships").select("tree_id").eq("user_id", ownerId),
  ]);
  if (!mine || !theirs) return false;
  const ours = new Set((mine as Array<{ tree_id: string }>).map((r) => r.tree_id));
  return (theirs as Array<{ tree_id: string }>).some((r) => ours.has(r.tree_id));
}
