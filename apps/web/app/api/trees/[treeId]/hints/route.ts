import { groupSupportingSources } from "@/lib/records/facts";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { listDecidedHints, listNewHints } from "@/lib/records/hints-query";

// Reads for Vondsten's finds: the canvas badge counts, one person's
// drawer section, and the tree-wide inbox — three views over the same
// listNewHints query (lib/records/hints-query.ts), picked by
// `?view=`/`?personId=`. The Records page's server render calls the same
// function for its first paint, so this route only has to serve the
// client-side refresh (scope changes, post-decide re-fetch).
//
// RLS (is_tree_member) is the actual gate here; a non-member's query
// simply returns no rows rather than an error, matching the medical
// route's posture for the same reason — so unlike most routes this one
// only needs the LOCAL session check (no auth.getUser() round trip) to
// answer 401 for a signed-out caller, which is why it is listed in
// middleware's AUTH_REFRESH_SKIP in the first place.

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  if (!UUID_RE.test(treeId)) {
    return NextResponse.json({ ok: false, error: "bad_tree" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const view = req.nextUrl.searchParams.get("view");
  const personId = req.nextUrl.searchParams.get("personId");
  if (personId && !UUID_RE.test(personId)) {
    return NextResponse.json({ ok: false, error: "bad_person" }, { status: 400 });
  }

  if (view === "decided") {
    const decided = await listDecidedHints(db, treeId, { viewerId: session.user.id });
    if (!decided.ok) {
      return NextResponse.json({ ok: false, error: decided.error }, { status: 500 });
    }
    return NextResponse.json({ ok: true, hints: decided.hints });
  }

  const result = await listNewHints(db, treeId, {
    personId,
    limit: view === "counts" ? 2000 : 50,
    withExplanations: view !== "counts",
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
  }

  if (view === "counts") {
    const counts: Record<string, number> = {};
    for (const group of groupSupportingSources(result.hints)) {
      const personId = group.rows[0].personId;
      counts[personId] = (counts[personId] ?? 0) + 1;
    }
    return NextResponse.json({ ok: true, counts });
  }

  return NextResponse.json({ ok: true, hints: result.hints });
}
