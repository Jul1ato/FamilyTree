import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { changeActorsRateLimit } from "@/lib/ratelimit";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChangeActorRow } from "@/lib/changes/types";

// Who has edited this tree, and how much — the History toolbar's actor
// dropdown and the header stats strip.
//
// This used to be part of the History page's own server render, fetched
// alongside the change feed on every single navigation. It has no
// business being there: filter/search navigations happen constantly
// while a reader explores the toolbar (every keystroke that settles,
// every chip click), but who has ever edited the tree barely changes —
// certainly not once per click. Re-running a tree-wide GROUP BY on every
// one of those was pure waste, and reachable production traffic (unlike
// the isolated single-connection timing this route was diagnosed
// against) is exactly where a small redundant query per request adds up
// into "the page feels slow". Moving it here means the client fetches it
// ONCE per tree, independent of the URL's filter state.
//
// RPC gates on membership itself, same as every other change_log reader,
// so there is no service-role client here.

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  if (!UUID_RE.test(treeId)) {
    return NextResponse.json({ error: "invalid_tree" }, { status: 400 });
  }

  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  await ensureFreshSession(db);
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) {
    return NextResponse.json({ error: "not_signed_in" }, { status: 401 });
  }

  const { success } = await changeActorsRateLimit.limit(session.user.id);
  if (!success) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { data, error } = await db.rpc("list_tree_change_actors", {
    p_tree_id: treeId,
  });
  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: "unknown" }, { status: 500 });
  }

  return NextResponse.json({ actors: (data ?? []) as ChangeActorRow[] });
}
