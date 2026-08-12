import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { reunionChatRateLimit, reunionChatDailyRateLimit } from "@/lib/ratelimit";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { getAnthropic, AI_MODEL, AI_BETAS } from "@/lib/ai/client";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import {
  buildReunionMessages,
  MAX_MESSAGE_CHARS,
  reunionEligible,
  sanitizeReply,
  type ReunionPhotoRef,
} from "@/lib/ai/reunion";
import {
  assembleReunionDossier,
  buildReunionSystemPrompt,
} from "@/lib/ai/reunion-server";
import { dossierIsThin } from "@/lib/ai/story";
import type { AiChatTurn } from "@/lib/ai/proposals";
import type { Locale } from "@/lib/i18n/translations";
import logger from "@/lib/logger";

// Weerzien — one turn of a conversation with someone who has died.
//
// Structurally this is the Ask-AI chat route with the tools taken out and
// the privacy screws tightened. Same guard stack in the same order, same
// caps, same refusal handling, same cached-system-prompt shape. The
// differences are all deliberate:
//
//  * No tools, at all. The model reads a dossier this route assembled and
//    answers from it. There is nothing for it to call, so there is
//    nothing to gate per role — every member, viewers included, may talk
//    to an ancestor.
//
//  * The person is resolved through the payload RPC rather than by
//    selecting from `persons`. persons_select has no hidden conjunct, so
//    a direct select would happily hand an owner-hidden person to
//    anybody who guessed the id. fetchRawPayload(includeHidden=false)
//    drops them, and "not in the payload" becomes a 404 here.
//
//  * Nothing is persisted. No transcript table, no logged prompt, no
//    stored reply. The conversation lives in the browser tab and dies
//    with it — which is what the interstitial promises, and the only
//    honest way to hold a family's grief.
//
// Node runtime (Anthropic SDK + pino are Node-only), no streaming — for
// the reason the chat route gives: this app has never streamed, and the
// scene's entrance animation covers the latency by design.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Visible reply plus thinking — max_tokens caps the two together. */
const MAX_TOKENS = 4096;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Body {
  personId?: unknown;
  intent?: unknown;
  message?: unknown;
  history?: unknown;
  locale?: unknown;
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

  const parsed = await readJsonCapped<Body>(req, 131_072);
  if (!parsed.ok) return parsed.response;

  const personId =
    typeof parsed.data.personId === "string" && UUID_RE.test(parsed.data.personId)
      ? parsed.data.personId
      : null;
  if (!personId) {
    return NextResponse.json({ ok: false, error: "bad_person" }, { status: 400 });
  }

  // Greeting XOR a message. A greeting request carries no text of its
  // own — the server supplies the trigger, so a client can never invent
  // protocol lines and pass them off as stage directions.
  const isGreeting = parsed.data.intent === "greeting";
  const message =
    typeof parsed.data.message === "string" ? parsed.data.message.trim() : "";
  if (!isGreeting && !message) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json({ ok: false, error: "too_long" }, { status: 400 });
  }

  const db = await createSupabaseServerClient();
  // Middleware skips updateSession() for everything under /ai/, so
  // freshness is this route's job — cheap when the token is fine.
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const [perMinute, perDay] = await Promise.all([
    reunionChatRateLimit.limit(user.id),
    reunionChatDailyRateLimit.limit(user.id),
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

  // Membership is access and nothing more here — there is no tool set to
  // vary by role. A viewer gets exactly what an owner gets.
  const { data: membership, error: memberErr } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) {
    logger.error({ err: memberErr, treeId }, "reunion: membership lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const role = (membership as { role?: string } | null)?.role;
  if (!role) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  let anthropic: ReturnType<typeof getAnthropic>;
  try {
    anthropic = getAnthropic();
  } catch (err) {
    logger.error({ err }, "reunion: ANTHROPIC_API_KEY is not configured");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);
  if (!settings.reunionEnabled) {
    return NextResponse.json({ ok: false, error: "disabled" }, { status: 403 });
  }

  const { data: tree } = await db
    .from("trees")
    .select("name")
    .eq("id", treeId)
    .maybeSingle();
  const treeName = (tree as { name?: string } | null)?.name ?? "";

  let payload;
  try {
    // includeHidden=false unconditionally, and this is load-bearing
    // rather than defensive: it is the ONLY thing standing between a
    // guessed person id and a hidden person's whole life. An owner can
    // toggle hidden persons back on in the canvas; they cannot summon
    // one here, because the RPC never returns them to this route.
    payload = await fetchRawPayload(db as unknown as SupabaseClient, treeId, false);
  } catch (err) {
    logger.error({ err, treeId }, "reunion: payload fetch failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const indexes = buildIndexes(payload);
  const person = indexes.personById.get(personId);
  if (!person) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  if (!reunionEligible(person)) {
    return NextResponse.json({ ok: false, error: "not_eligible" }, { status: 422 });
  }

  let dossier;
  let photoPaths;
  try {
    ({ dossier, photoPaths } = await assembleReunionDossier(
      db as unknown as SupabaseClient,
      treeId,
      person,
      indexes
    ));
  } catch (err) {
    logger.error({ err, treeId }, "reunion: dossier assembly failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  // Not enough recorded to portray anyone. Answered before the model is
  // called, so a thin person costs nothing — and the client turns this
  // into an invitation to add notes and photos rather than an error.
  // Photos deliberately do not count as signals: a face with no life
  // behind it is exactly the case this guard exists for.
  if (dossierIsThin(dossier)) {
    return NextResponse.json({ ok: true, thin: true });
  }

  const locale: Locale = parsed.data.locale === "en" ? "en" : "nl";
  const system = buildReunionSystemPrompt(dossier, locale, treeName);

  // Text-only history, same reasoning as the chat route: the transcript
  // is client-supplied, so it is replayed as words and never as anything
  // the server would act on.
  const rawHistory = Array.isArray(parsed.data.history) ? parsed.data.history : [];
  const history = rawHistory.filter((t): t is AiChatTurn => {
    if (typeof t !== "object" || t === null) return false;
    const turn = t as { role?: unknown; text?: unknown };
    return (
      (turn.role === "user" || turn.role === "assistant") &&
      typeof turn.text === "string" &&
      turn.text.length > 0
    );
  });
  const messages = buildReunionMessages(history, isGreeting ? null : message);

  try {
    const reply = await anthropic.beta.messages.create({
      model: AI_MODEL,
      max_tokens: MAX_TOKENS,
      betas: [...AI_BETAS],
      fallbacks: "default",
      // Low, not medium: this is a spoken persona, not a reasoning task.
      // The dossier is right there and the answer is two to five
      // sentences; what latency buys here is nothing a visitor would
      // notice in the writing and everything they would notice in the
      // pause. Thinking is NOT disabled — turning it off on this model
      // family has known failure modes (leaked tags, plain-text tool
      // calls), and a small budget is not the same as no budget.
      output_config: { effort: "low" },
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
      ],
      messages,
    });

    if (reply.stop_reason === "refusal") {
      logger.warn(
        { treeId, category: reply.stop_details?.category ?? null },
        "reunion: model declined"
      );
      // 200, and no text. The client shows its own neutral line — a
      // refusal rendered in persona would be the portrayal refusing its
      // own family, which is a much worse thing to read.
      return NextResponse.json({ ok: true, refusal: true });
    }

    const raw = reply.content
      .filter((b): b is { type: "text"; text: string } & typeof b => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    if (!raw) {
      // Almost always thinking eating the whole budget. Nothing to say
      // and nothing to salvage, so it is an error rather than a silence.
      logger.warn({ treeId, stop: reply.stop_reason }, "reunion: empty reply");
      return NextResponse.json({ ok: false, error: "ai_failed" }, { status: 502 });
    }

    const { text, photoIds } = sanitizeReply(raw, new Set(photoPaths.keys()));
    const captions = new Map(dossier.photos.map((p) => [p.id, p]));
    const photos: ReunionPhotoRef[] = photoIds.flatMap((id) => {
      const paths = photoPaths.get(id);
      const meta = captions.get(id);
      if (!paths) return [];
      return [
        {
          id,
          caption: meta?.caption ?? null,
          dateTaken: meta?.dateTaken ?? null,
          // The colorized derivative when there is one: the scene is lit
          // for it, and this is where a family sees their own photograph
          // in colour for the first time. /api/photos re-authorizes on
          // every load, so this stays a permanent URL rather than a
          // signed one that goes stale in the transcript.
          url: `/api/photos/${paths.colorPath ?? paths.storagePath}`,
          // Which variant that turned out to be, said out loud rather
          // than left for the client to guess. The badge it drives is a
          // promise: inferred colour is imagination, not record.
          colorized: !!paths.colorPath,
        },
      ];
    });

    const usage = {
      input: reply.usage.input_tokens ?? 0,
      output: reply.usage.output_tokens ?? 0,
      cacheRead: reply.usage.cache_read_input_tokens ?? 0,
      cacheWrite: reply.usage.cache_creation_input_tokens ?? 0,
    };
    // cacheRead stuck at 0 across a session means something volatile got
    // into buildReunionSystemPrompt and every turn is paying full price
    // for a 5 000-token prefix. That is the number to watch.
    logger.info(
      { treeId, role, usage, photos: photos.length, greeting: isGreeting },
      "reunion chat turn"
    );

    return NextResponse.json({ ok: true, text, photos });
  } catch (err) {
    logger.error({ err, treeId }, "reunion: model call failed");
    return NextResponse.json({ ok: false, error: "ai_failed" }, { status: 502 });
  }
}
