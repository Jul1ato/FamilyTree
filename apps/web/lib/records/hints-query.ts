import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HintSummary } from "./hints";
import { annotateDuplicates, type HintListItem } from "./hint-display";
import logger from "@/lib/logger";

// The one query behind all three finds views — the canvas badge counts,
// one person's drawer section, and the tree-wide inbox. Shared by the
// API route (client refresh/scope-change) and the Records page's server
// render (first paint), so neither can drift from what "new" means.
//
// record_hints' RLS (is_tree_member) has no idea a person is hidden —
// unlike persons_select, it was never going to duplicate that logic in a
// second policy. So this re-joins the hint rows against persons THROUGH
// THE CALLER'S OWN CLIENT, the same "not in the payload means no" stance
// the enrich route takes: a hint whose person didn't come back from that
// second query — hidden, a placeholder, or simply gone — never reaches
// the result, badge count included.

interface HintRow {
  id: string;
  person_id: string;
  provider: string;
  external_id: string;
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

export type ListNewHintsResult =
  | { ok: true; hints: HintListItem[] }
  | { ok: false; error: "query_failed" };

export async function listNewHints(
  db: SupabaseClient,
  treeId: string,
  opts: { personId?: string | null; limit?: number } = {}
): Promise<ListNewHintsResult> {
  let query = db
    .from("record_hints")
    .select("id, person_id, provider, external_id, score, summary, url, found_at")
    .eq("tree_id", treeId)
    .eq("status", "new")
    .order("score", { ascending: false })
    .limit(opts.limit ?? 50);
  if (opts.personId) query = query.eq("person_id", opts.personId);

  const { data, error } = await query;
  if (error) {
    logger.error({ err: error, treeId }, "listNewHints: query failed");
    return { ok: false, error: "query_failed" };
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
      logger.error({ err: personErr, treeId }, "listNewHints: person re-join failed");
      return { ok: false, error: "query_failed" };
    }
    for (const p of (personRows ?? []) as PersonRow[]) {
      if (p.hidden || p.is_placeholder) continue;
      visible.add(p.id);
      nameOf.set(p.id, p.name || "N.N.");
    }
  }

  const filtered = rows.filter((r) => visible.has(r.person_id));
  const withoutDup = filtered.map((r) => ({
    id: r.id,
    personId: r.person_id,
    personName: nameOf.get(r.person_id) ?? "N.N.",
    score: r.score,
    summary: r.summary,
    url: r.url,
    foundAt: r.found_at,
    externalId: `${r.provider}:${r.external_id}`,
  }));

  return { ok: true, hints: annotateDuplicates(withoutDup) };
}
