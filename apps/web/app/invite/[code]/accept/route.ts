import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { acceptInviteCore, revalidateAfterInviteAccept } from "@/lib/invites/accept";

export const dynamic = "force-dynamic";

/**
 * Accepting an invite is a mutation (it burns a single-use code and
 * writes a membership row), so it belongs in a route handler, not in the
 * landing page's render — Next 15 throws if a Server Component calls
 * revalidateTag/revalidatePath during render, which is exactly what the
 * old auto-accept-during-render code path did: the RPC would succeed and
 * then the page would 500, leaving the invitee to reload and find
 * membership already granted. Landing here from a redirect avoids that
 * entirely.
 *
 * Uses NextResponse.redirect(), not redirect() from next/navigation —
 * see the cookie-handling note on app/auth/callback/route.ts. This route
 * doesn't mint a session itself, but middleware's session refresh for
 * /invite/* still runs ahead of it, and staying consistent avoids
 * reintroducing that class of bug.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.redirect(
      new URL(`/login?next=${encodeURIComponent(`/invite/${code}`)}`, request.url)
    );
  }

  const result = await acceptInviteCore(code);
  if (result.ok) {
    revalidateAfterInviteAccept(result.treeId);
    return NextResponse.redirect(new URL(`/t/${result.treeId}/tree-v6`, request.url));
  }
  if (result.error === "already_member" && result.treeId) {
    return NextResponse.redirect(new URL(`/t/${result.treeId}/tree-v6`, request.url));
  }
  return NextResponse.redirect(new URL(`/invite/${code}?e=${result.error}`, request.url));
}
