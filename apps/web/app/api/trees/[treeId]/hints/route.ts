import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { HintSummary } from "@/lib/records/hints";
import logger from "@/lib/logger";

// Reads for Vondsten's finds: the canvas badge counts, one person's
// drawer section, and the tree-wide inbox — three views over the same
// query, picked by `?view=`/`?personId=`.
//
// record_hints' RLS (is_tree_member) has no idea a person is hidden —
// unlike persons_select, it was never going to duplicate that logic in a
// second policy. So every view here re-joins the hint rows against
// persons THROUGH THE CALLER'S OWN CLIENT, the same "not in the payload
// means no" stance the enrich route takes: a hint whose person didn't
// come back from that second query — hidden, a placeholder, or simply
// gone — never reaches the response, badge count included.

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface HintRow {
  id: string;
  person_id: string;
  score: number;
  summary: HintSummary;
  url: string;
  found_at: string;
}

interface PersonRow {
  id: string;
  name: string;
  hidden: boolean;
  is_placeholder: boolean;
}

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
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const view = req.nextUrl.searchParams.get("view");
  const personId = req.nextUrl.searchParams.get("personId");
  if (personId && !UUID_RE.test(personId)) {
    return NextResponse.json({ ok: false, error: "bad_person" }, { status: 400 });
  }

  // RLS (is_tree_member) is the actual gate here; a non-member's query
  // simply returns no rows rather than an error, matching the medical
  // route's posture for the same reason.
  let query = db
    .from("record_hints")
    .select("id, person_id, score, summary, url, found_at")
    .eq("tree_id", treeId)
    .eq("status", "new")
    .order("score", { ascending: false })
    .limit(view === "counts" ? 2000 : 50);
  if (personId) query = query.eq("person_id", personId);

  const { data, error } = await query;
  if (error) {
    logger.error({ err: error, treeId }, "hints: query failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const rows = (data ?? []) as HintRow[];

  const personIds = [...new Set(rows.map((r) => r.person_id))];
  const visible = new Set<string>();
  const nameOf = new Map<string, string>();
  if (personIds.length > 0) {
    const { data: personRows, error: personErr } = await db
      .from("persons")
      .select("id, name, hidden, is_placeholder")
      .eq("tree_id", treeId)
      .in("id", personIds);
    if (personErr) {
      logger.error({ err: personErr, treeId }, "hints: person re-join failed");
      return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
    }
    for (const p of (personRows ?? []) as PersonRow[]) {
      if (p.hidden || p.is_placeholder) continue;
      visible.add(p.id);
      nameOf.set(p.id, p.name || "N.N.");
    }
  }
  const filtered = rows.filter((r) => visible.has(r.person_id));

  if (view === "counts") {
    const counts: Record<string, number> = {};
    for (const r of filtered) counts[r.person_id] = (counts[r.person_id] ?? 0) + 1;
    return NextResponse.json({ ok: true, counts });
  }

  const hints = filtered.map((r) => ({
    id: r.id,
    personId: r.person_id,
    personName: nameOf.get(r.person_id) ?? "N.N.",
    score: r.score,
    summary: r.summary,
    url: r.url,
    foundAt: r.found_at,
  }));
  return NextResponse.json({ ok: true, hints });
}
