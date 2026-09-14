import { resolveLocale } from "@/lib/i18n/locales";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { hintExplainRateLimit, hintExplainDailyRateLimit } from "@/lib/ratelimit";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import type { TreePerson } from "@/lib/tree/types";
import { aiConfigured } from "@/lib/ai/client";
import { buildHintExplainInput, generateHintExplanations } from "@/lib/ai/hint-explain";
import type { HintSummary } from "@/lib/records/hints";
import {
  explanationUsableIn,
  HINT_EXPLAIN_MAX_GROUPS,
  HINT_EXPLAIN_MAX_IDS,
} from "@/lib/records/hint-display";
import { serviceSupabase } from "@/lib/supabase/service";
import type { Locale } from "@/lib/i18n/translations";
import logger from "@/lib/logger";

// "Why this may fit" for a batch of Vondsten finds — generated lazily,
// once per hint ever. Display-only: this route never touches status,
// score, or summary, and its answer is not consulted by decideHint.
//
// Same heavy-auth shape as the resolve route (getUser + rate limit +
// explicit role check), because unlike the read-only GET on ../hints
// this one spends real money. Persisted via the service role — the
// same posture recordHintDecisionInChangeLog takes, and for the same
// reason: authenticated's grant on record_hints is column-scoped to
// (status, decided_at, decided_by, source_id), so an explanation write
// was never going to fit under the caller's own RLS.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A request may ask for at most this many hints in one call, covering
 *  at most this many distinct people — one model call per person, run
 *  concurrently, so the group cap is what bounds a request's spend.
 *  Shared with FindsPanel's batcher; see hint-display.ts. */
const MAX_REQUESTED = HINT_EXPLAIN_MAX_IDS;
const MAX_GROUPS = HINT_EXPLAIN_MAX_GROUPS;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Body {
  hintIds?: unknown;
  locale?: unknown;
}

interface HintRow {
  id: string;
  person_id: string;
  score: number;
  summary: HintSummary;
  explanation: string | null;
  explanation_locale: string | null;
  explained_at: string | null;
}

/** Deceased only — the person's recorded state may have changed since
 *  the hint was found, same re-check the resolve route makes. */
function deceased(p: TreePerson | undefined): p is TreePerson {
  return !!p && p.alive === false && !p.isPlaceholder;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const { treeId } = await params;
  if (!UUID_RE.test(treeId)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  const parsed = await readJsonCapped<Body>(req, 4096);
  if (!parsed.ok) return parsed.response;

  const rawIds = Array.isArray(parsed.data.hintIds) ? parsed.data.hintIds : [];
  const hintIds = [...new Set(rawIds.filter((v): v is string => typeof v === "string"))];
  if (
    hintIds.length === 0 ||
    hintIds.length > MAX_REQUESTED ||
    hintIds.some((id) => !UUID_RE.test(id))
  ) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const locale: Locale = resolveLocale(parsed.data.locale);

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const { success } = await hintExplainRateLimit.limit(user.id);
  if (!success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { data: membership, error: memberErr } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) {
    logger.error({ err: memberErr, treeId }, "hints/explain: membership lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const role = (membership as { role?: string } | null)?.role;
  if (role !== "owner" && role !== "admin" && role !== "editor") {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  if (!aiConfigured()) {
    logger.error("hints/explain: ANTHROPIC_API_KEY is not configured");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  const { data: rows, error: rowsErr } = await db
    .from("record_hints")
    .select("id, person_id, score, summary, explanation, explanation_locale, explained_at")
    .eq("tree_id", treeId)
    .eq("status", "new")
    .in("id", hintIds);
  if (rowsErr) {
    logger.error({ err: rowsErr, treeId }, "hints/explain: hint lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  // A stored explanation only counts as an answer if it is in the
  // language being asked for. It is written once and then read forever,
  // including by the drawer's FindsSection, which never asks for one of
  // its own — so an explanation generated while someone had the UI in
  // English used to stay English for every Dutch reader afterwards.
  // Treating the mismatch as "not explained yet" costs one light-model
  // call per hint per language and is what makes it self-heal.
  const explanations: Record<string, string> = {};
  const needExplain: HintRow[] = [];
  for (const row of (rows ?? []) as HintRow[]) {
    if (row.explained_at && explanationUsableIn(row.explanation, row.explanation_locale, locale)) {
      explanations[row.id] = row.explanation!;
    } else {
      needExplain.push(row);
    }
  }

  if (needExplain.length === 0) {
    return NextResponse.json({ ok: true, explanations });
  }

  const byPerson = new Map<string, HintRow[]>();
  for (const row of needExplain) {
    if (!byPerson.has(row.person_id)) byPerson.set(row.person_id, []);
    byPerson.get(row.person_id)!.push(row);
  }
  const personIds = [...byPerson.keys()].slice(0, MAX_GROUPS);

  // Full per-person context (every 'new' hint on that person, not just
  // the ones requested) so the model can be honest when several index
  // entries compete for the same name — see hint-explain.ts's header.
  const [{ success: dailyOk }, { data: contextRows, error: contextErr }, payloadResult] =
    await Promise.all([
      hintExplainDailyRateLimit.limit(user.id, personIds.length),
      db
        .from("record_hints")
        .select("id, person_id, score, summary")
        .eq("tree_id", treeId)
        .eq("status", "new")
        .in("person_id", personIds),
      fetchRawPayload(db as unknown as SupabaseClient, treeId, false).then(
        (payload) => ({ ok: true as const, payload }),
        (err) => ({ ok: false as const, err })
      ),
    ]);
  if (!dailyOk) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }
  if (contextErr) {
    logger.error({ err: contextErr, treeId }, "hints/explain: context lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  if (!payloadResult.ok) {
    logger.error({ err: payloadResult.err, treeId }, "hints/explain: payload fetch failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const indexes = buildIndexes(payloadResult.payload);

  const contextByPerson = new Map<string, Array<{ id: string; score: number; summary: HintSummary }>>();
  for (const row of (contextRows ?? []) as Array<{
    id: string;
    person_id: string;
    score: number;
    summary: HintSummary;
  }>) {
    if (!contextByPerson.has(row.person_id)) contextByPerson.set(row.person_id, []);
    contextByPerson.get(row.person_id)!.push({ id: row.id, score: row.score, summary: row.summary });
  }

  const svc = serviceSupabase();
  const now = new Date().toISOString();

  await Promise.all(
    personIds.map(async (personId) => {
      const target = indexes.personById.get(personId);
      if (!deceased(target)) return;

      const requestedForPerson = byPerson.get(personId) ?? [];
      const explainIds = new Set(requestedForPerson.map((r) => r.id));
      const context = contextByPerson.get(personId) ?? [];
      const input = buildHintExplainInput(target, indexes, context, explainIds);

      const result = await generateHintExplanations(input, locale);
      if (!result) return;

      await Promise.all(
        [...result.entries()].map(async ([hintId, text]) => {
          explanations[hintId] = text;
          // Write-once PER LANGUAGE, not write-once outright: an
          // explanation already stored in the language being asked for
          // is left alone (that is the guard against two concurrent
          // requests both paying for the same text), but one stored in
          // the other language — or from before the locale was recorded
          // at all — is replaced by this one.
          const { error } = await svc
            .from("record_hints")
            .update({ explanation: text, explanation_locale: locale, explained_at: now })
            .eq("id", hintId)
            .or(
              `explained_at.is.null,explanation_locale.is.null,explanation_locale.neq.${locale}`
            );
          if (error) {
            logger.warn({ err: error, treeId, hintId }, "hints/explain: persist failed");
          }
        })
      );
    })
  );

  return NextResponse.json({ ok: true, explanations });
}
