import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HintSummary } from "./hints";
import {
  annotateDuplicates,
  toDecidedItem,
  type DecidedHintItem,
  type HintListItem,
} from "./hint-display";
import { serviceSupabase } from "@/lib/supabase/service";
import logger from "@/lib/logger";
import { assessFacts, type ExtractedFacts } from "./facts";

// The two queries behind every finds view. listNewHints backs the canvas
// badge counts, one person's drawer section and the tree-wide inbox;
// listDecidedHints backs the "Previously decided" section (records
// round 2) — same table, same person-visibility join, a different status
// filter and sort column. Shared by the API route (client refresh/scope
// change) and the Records page's server render (first paint), so neither
// can drift from what "new" or "decided" means.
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
  explanation?: string | null;
  explanation_locale?: string | null;
}

interface DecidedHintRow extends HintRow {
  status: string;
  decided_at: string;
  decided_by: string | null;
}

interface PersonRow {
  id: string;
  name: string;
  hidden: boolean;
  is_placeholder: boolean;
  birth_date?: string | null;
  death_date?: string | null;
  bp?: { name: string } | null;
  dp?: { name: string } | null;
}

type VisibleNamesResult =
  | { ok: true; nameOf: Map<string, string>; current: Map<string, ExtractedFacts> }
  | { ok: false; error: "query_failed" };

async function resolveVisiblePersonNames(
  db: SupabaseClient,
  treeId: string,
  personIds: string[]
): Promise<VisibleNamesResult> {
  const nameOf = new Map<string, string>();
  const current = new Map<string, ExtractedFacts>();
  if (personIds.length === 0) return { ok: true, nameOf, current };

  const { data, error } = await db
    .from("persons")
    .select("id, name, hidden, is_placeholder, birth_date, death_date, bp:places!persons_birth_place_id_fkey(name), dp:places!persons_death_place_id_fkey(name)")
    .eq("tree_id", treeId)
    .in("id", personIds);
  if (error) {
    logger.error({ err: error, treeId }, "hints-query: person re-join failed");
    return { ok: false, error: "query_failed" };
  }
  for (const p of (data ?? []) as unknown as PersonRow[]) {
    if (p.hidden || p.is_placeholder) continue;
    nameOf.set(p.id, p.name || "N.N.");
    current.set(p.id, { birthPlace: p.bp?.name ?? "", deathPlace: p.dp?.name ?? "", birthDateRaw: p.birth_date ?? "", deathDateRaw: p.death_date ?? "" });
  }
  return { ok: true, nameOf, current };
}

export type ListNewHintsResult =
  | { ok: true; hints: HintListItem[] }
  | { ok: false; error: "query_failed" };

export async function listNewHints(
  db: SupabaseClient,
  treeId: string,
  opts: {
    personId?: string | null;
    limit?: number;
    /** False for the counts view (up to 2000 rows) — that read only
     *  ever counts hints per person and has no business hauling every
     *  explanation string along with it. Defaults true. */
    withExplanations?: boolean;
  } = {}
): Promise<ListNewHintsResult> {
  const columns = opts.withExplanations === false
    ? "id, person_id, provider, external_id, score, summary, url, found_at"
    : "id, person_id, provider, external_id, score, summary, url, found_at, explanation, explanation_locale";
  let query = db
    .from("record_hints")
    .select(columns)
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
  // `columns` is a runtime string, not a literal, so the query builder's
  // compile-time column parser can't type this select — it falls back to
  // a ParserError type that has to be cast through `unknown` first.
  const rows = ((data ?? []) as unknown) as HintRow[];

  const personIds = [...new Set(rows.map((r) => r.person_id))];
  const names = await resolveVisiblePersonNames(db, treeId, personIds);
  if (!names.ok) return names;

  const filtered = rows.filter((r) => names.nameOf.has(r.person_id));
  const withoutDup = filtered.map((r) => ({
    id: r.id,
    personId: r.person_id,
    personName: names.nameOf.get(r.person_id) ?? "N.N.",
    score: r.score,
    summary: r.summary,
    facts: assessFacts(r.summary.extractedFacts ?? {}, names.current.get(r.person_id) ?? {}),
    url: r.url,
    foundAt: r.found_at,
    externalId: `${r.provider}:${r.external_id}`,
    explanation: r.explanation ?? null,
    explanationLocale: r.explanation_locale ?? null,
  }));

  return { ok: true, hints: annotateDuplicates(withoutDup) };
}

export type ListDecidedHintsResult =
  | { ok: true; hints: DecidedHintItem[] }
  | { ok: false; error: "query_failed" };

/**
 * The "Previously decided" section's read. Newest decision first, same
 * visibility join as listNewHints — a hint about a person who has since
 * been hidden must disappear from this list exactly as it would from the
 * inbox.
 *
 * Decider names come from a SEPARATE service-role read, run only after
 * the caller's-own-client hint read above has already proven the caller
 * may see these rows — the same order list_tree_changes' actor_name
 * disclosure follows (0047): membership is what gates the row, the name
 * is what makes the row readable.
 */
export async function listDecidedHints(
  db: SupabaseClient,
  treeId: string,
  opts: { viewerId?: string | null; limit?: number } = {}
): Promise<ListDecidedHintsResult> {
  const { data, error } = await db
    .from("record_hints")
    .select(
      "id, person_id, provider, external_id, score, summary, url, found_at, status, decided_at, decided_by, explanation, explanation_locale"
    )
    .eq("tree_id", treeId)
    .in("status", ["accepted", "dismissed"])
    .order("decided_at", { ascending: false })
    .limit(opts.limit ?? 20);
  if (error) {
    logger.error({ err: error, treeId }, "listDecidedHints: query failed");
    return { ok: false, error: "query_failed" };
  }
  const rows = (data ?? []) as DecidedHintRow[];

  const personIds = [...new Set(rows.map((r) => r.person_id))];
  const names = await resolveVisiblePersonNames(db, treeId, personIds);
  if (!names.ok) return names;
  const filtered = rows.filter((r) => names.nameOf.has(r.person_id));

  const deciderIds = [
    ...new Set(filtered.map((r) => r.decided_by).filter((id): id is string => !!id)),
  ];
  const deciderNames = new Map<string, string>();
  if (deciderIds.length > 0) {
    const svc = serviceSupabase();
    const { data: profileRows, error: profileErr } = await svc
      .from("profiles")
      .select("id, display_name")
      .in("id", deciderIds);
    if (profileErr) {
      // A name we couldn't resolve renders as "a member" rather than
      // failing the whole section — the decision itself is the point.
      logger.warn({ err: profileErr, treeId }, "listDecidedHints: decider names failed");
    } else {
      for (const p of (profileRows ?? []) as { id: string; display_name: string | null }[]) {
        if (p.display_name) deciderNames.set(p.id, p.display_name);
      }
    }
  }

  return {
    ok: true,
    hints: filtered.map((r) =>
      toDecidedItem(
        {
          id: r.id,
          personId: r.person_id,
          score: r.score,
          summary: r.summary,
          url: r.url,
          status: r.status,
          decidedAt: r.decided_at,
          decidedBy: r.decided_by,
          explanation: r.explanation ?? null,
          explanationLocale: r.explanation_locale ?? null,
        },
        names.nameOf.get(r.person_id) ?? "N.N.",
        r.decided_by ? (deciderNames.get(r.decided_by) ?? null) : null,
        opts.viewerId ?? null
      )
    ),
  };
}
