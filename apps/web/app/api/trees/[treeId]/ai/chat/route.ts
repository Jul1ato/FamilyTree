import { resolveLocale } from "@/lib/i18n/locales";
import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import { querySchema } from "@/lib/insights/types";
import { loadDivorces } from "@/lib/insights/server";
import { buildInsightsTools, INSIGHTS_PROMPT, type InsightChart } from "@/lib/insights/ai";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { aiChatRateLimit, aiChatDailyRateLimit } from "@/lib/ratelimit";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { aiConfigured } from "@/lib/ai/client";
import { completeWithTools } from "@/lib/ai/tool-fallback";
import {
  buildChatTools,
  buildSystemPrompt,
  type TreeRole,
} from "@/lib/ai/chat-tools";
import type { AiChatTurn, ProposedEdit } from "@/lib/ai/proposals";
import type { Locale } from "@/lib/i18n/translations";
import logger from "@/lib/logger";

// "Ask AI" — one question, one answer, several tool calls in between.
//
// The model never touches the database. It gets a set of pure functions
// over a payload this route fetched with the CALLER'S session client, so
// row-level security has already decided what exists before the first
// token is generated. Hidden persons are filtered by the RPC; medical
// tables are behind an AAL2 gate and are not reachable from any tool.
//
// Edits are proposals, never writes: propose_edit records a typed
// intention, the panel renders a confirmation card, and the browser then
// calls the same mutation surfaces the drawer uses — which log a
// change_log row and stay revertable. Viewers are not offered the tool
// at all.
//
// Node runtime (the Anthropic SDK and pino are both Node-only) and no
// streaming: nothing else in this app streams, and a spinner plus a
// status line is a smaller first version than the app's first SSE
// surface. maxDuration covers a worst case of eight tool iterations.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Visible answer plus thinking — max_tokens caps the two together. */
const MAX_TOKENS = 8192;
/** Tool round trips before the runner gives up and answers with what it has. */
const MAX_ITERATIONS = 8;
/** Conversation turns the client may replay. Beyond this, the oldest go. */
const MAX_HISTORY_TURNS = 20;
/** One question. Long enough to paste a paragraph from a certificate. */
const MAX_MESSAGE_CHARS = 4000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Body {
  insights?: unknown;
  message?: unknown;
  history?: unknown;
  focusedPersonId?: unknown;
  locale?: unknown;
}

function asRole(v: unknown): TreeRole | null {
  return v === "owner" || v === "admin" || v === "editor" || v === "viewer"
    ? v
    : null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const crossSite = rejectCrossSite(req);
  if (crossSite) return crossSite;

  const { treeId } = await params;
  if (!UUID_RE.test(treeId)) {
    return NextResponse.json({ ok: false, error: "bad_tree" }, { status: 400 });
  }

  // 128KB: twenty turns of replayed history plus a long question. The
  // cap is enforced on the body actually read, not on Content-Length.
  const parsed = await readJsonCapped<Body>(req, 131_072);
  if (!parsed.ok) return parsed.response;

  const insights = parsed.data.insights === undefined ? undefined : querySchema.safeParse(parsed.data.insights);
  if (insights && !insights.success) return NextResponse.json({ ok: false, error: "invalid_insights" }, { status: 400 });

  const message = typeof parsed.data.message === "string"
    ? parsed.data.message.trim()
    : "";
  if (!message) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json({ ok: false, error: "too_long" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  // Middleware skips updateSession() for this path (AUTH_REFRESH_SKIP)
  // so a bounce to /login can't reach the panel as a 200 page of HTML.
  // That makes freshness this route's job: cheap when the token is fine,
  // one refresh when a tab has been open past the hour.
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  // Per-minute first (the cheap, common answer), then the daily budget.
  const [perMinute, perDay] = await Promise.all([
    aiChatRateLimit.limit(user.id),
    aiChatDailyRateLimit.limit(user.id),
  ]);
  if (!perMinute.success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }
  if (!perDay.success) {
    return NextResponse.json(
      { ok: false, error: "daily_limit" },
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }

  // Membership decides both access and which tools exist. RLS would
  // return an empty payload to a non-member anyway; answering 403 here
  // means they get a straight answer instead of "this tree is empty".
  const { data: membership, error: memberErr } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) {
    logger.error({ err: memberErr, treeId }, "ai chat: membership lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const role = asRole((membership as { role?: string } | null)?.role);
  if (!role) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  if (!aiConfigured()) {
    // A missing key is an operator problem, not a user problem — say so
    // loudly in the log and give the panel something it can explain.
    logger.error("ai chat: ANTHROPIC_API_KEY is not configured");
    return NextResponse.json(
      { ok: false, error: "not_configured" },
      { status: 503 }
    );
  }

  const { data: tree } = await db
    .from("trees")
    .select("name")
    .eq("id", treeId)
    .maybeSingle();
  const treeName = (tree as { name?: string } | null)?.name ?? "";

  let payload;
  try {
    // includeHidden=false unconditionally. Owners and admins can toggle
    // hidden persons back on in the canvas; the assistant is a different
    // surface, quoted and pasted elsewhere, and a privacy flag set by a
    // family should not be undone by a chat answer.
    payload = await fetchRawPayload(db as unknown as SupabaseClient, treeId, false);
  } catch (err) {
    logger.error({ err, treeId }, "ai chat: payload fetch failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const indexes = buildIndexes(payload);

  const proposals: ProposedEdit[] = [];
  const tools: BetaRunnableTool[] = buildChatTools({
    payload,
    indexes,
    treeId,
    role: insights ? "viewer" : role,
    db: db as unknown as SupabaseClient,
    proposals,
  }).filter(tool => !insights || (tool.name !== "get_tree_stats" && tool.name !== "rank_persons"));

  const insightCharts: InsightChart[] = [];
  if (insights?.success) {
    try {
      const events = await loadDivorces(db as unknown as SupabaseClient, treeId, payload);
      tools.push(...buildInsightsTools(payload, events, insights.data, insightCharts));
    } catch { return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 }); }
  }
  const locale: Locale = resolveLocale(parsed.data.locale);
  const system = buildSystemPrompt(locale, insights ? "viewer" : role, treeName) + (insights ? INSIGHTS_PROMPT : "");

  // History is text-only on purpose. Replaying tool_use / tool_result
  // blocks would mean trusting a client-supplied transcript of what the
  // server previously read; re-deriving from the question is cheaper to
  // reason about and costs one extra lookup at worst.
  const history = Array.isArray(parsed.data.history) ? parsed.data.history : [];
  const turns = history
    .filter((t): t is AiChatTurn => {
      if (typeof t !== "object" || t === null) return false;
      const turn = t as { role?: unknown; text?: unknown };
      return (
        (turn.role === "user" || turn.role === "assistant") &&
        typeof turn.text === "string" &&
        turn.text.length > 0
      );
    })
    .slice(-MAX_HISTORY_TURNS)
    .map((t) => ({
      role: t.role,
      content: t.text.slice(0, MAX_MESSAGE_CHARS),
    }));

  // The first message must be from the user; a truncated window can
  // start on an assistant turn.
  while (turns.length > 0 && turns[0].role === "assistant") turns.shift();

  // Volatile context rides on the last user message, never in `system`.
  // The system block carries the cache marker, and a focused-person id
  // that changes every turn would invalidate the whole prefix.
  const focusedId =
    typeof parsed.data.focusedPersonId === "string" &&
    UUID_RE.test(parsed.data.focusedPersonId)
      ? parsed.data.focusedPersonId
      : null;
  const focusedPerson = focusedId ? indexes.personById.get(focusedId) : undefined;
  const context = focusedPerson
    ? `<context>The user is currently looking at ${focusedPerson.name || "an unnamed person"} (id ${focusedPerson.id}). "This person", "him", "her" and "they" probably mean them.</context>\n\n`
    : "";

  try {
    const result = await completeWithTools(
      {
        system,
        messages: [...turns, { role: "user", content: `${context}${message}` }],
        maxTokens: MAX_TOKENS,
        // Interactive surface: medium keeps a simple lookup snappy while
        // still leaving room to think through a relationship path.
        effort: "medium",
        maxIterations: MAX_ITERATIONS,
        tools,
      },
      "ai-chat"
    );

    if (result.refusal) {
      logger.warn({ treeId }, "ai chat: model declined");
      return NextResponse.json({
        ok: true,
        refusal: true,
        text: "",
        proposals: [],
      });
    }

    // Cost lives in the logs, not in a dashboard nobody built. A run of
    // turns with cacheRead stuck at 0 (Anthropic path only — see
    // result.provider) is the signal that something volatile crept into
    // the cached prefix.
    logger.info(
      { treeId, role, provider: result.provider, usage: result.usage, proposals: proposals.length },
      "ai chat turn"
    );

    return NextResponse.json({ ok: true, text: result.text, proposals, usage: result.usage, ...(insights ? { charts: insightCharts } : {}) });
  } catch (err) {
    logger.error({ err, treeId }, "ai chat: model call failed");
    return NextResponse.json({ ok: false, error: "ai_failed" }, { status: 502 });
  }
}
