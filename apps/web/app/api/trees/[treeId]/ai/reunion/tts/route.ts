import { resolveLocale } from "@/lib/i18n/locales";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { reunionTtsRateLimit, reunionTtsCharsDailyLimit } from "@/lib/ratelimit";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { spendGuardAvailable } from "@/lib/ai/spend-guard";
import { voiceIdFor } from "@/lib/ai/reunion-server";
import logger from "@/lib/logger";

// Premium voice, proxied.
//
// The route exists for one reason that is not negotiable: ELEVENLABS_API_KEY
// is a billable credential and must never reach a browser. Everything
// else here follows from that — the client sends text, the server sends
// back audio, and the family's ElevenLabs account is never visible from
// the page.
//
// This is the app's first FAIL-CLOSED route. Every other limiter in the
// codebase lets the request through when Redis is unreachable, on the
// grounds that a safety net must not become a dependency. That reasoning
// inverts the moment a third party bills per character: a fail-open guard
// in front of a meter is not a guard. So if the bookkeeping is down, this
// answers 503 and the browser's own voice speaks instead — a downgrade
// nobody in the room will notice, versus a bill somebody will.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One reply. The persona is told to write two to five short sentences. */
const MAX_TEXT_CHARS = 1200;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Multilingual, because half this app's families speak Dutch and a
// monolingual English model reads Dutch names as if they were English
// ones — which, for a feature about someone's grandmother, is the single
// most jarring thing it could do.
const DEFAULT_MODEL = "eleven_multilingual_v2";

interface Body {
  text?: unknown;
  locale?: unknown;
  gender?: unknown;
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

  const parsed = await readJsonCapped<Body>(req, 16_384);
  if (!parsed.ok) return parsed.response;

  const text = typeof parsed.data.text === "string" ? parsed.data.text.trim() : "";
  if (!text) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }
  if (text.length > MAX_TEXT_CHARS) {
    return NextResponse.json({ ok: false, error: "too_long" }, { status: 400 });
  }
  const locale = resolveLocale(parsed.data.locale);
  const gender = typeof parsed.data.gender === "string" ? parsed.data.gender : "X";

  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  // Limiters before the database, exactly as the chat route orders them:
  // an unauthenticated flood is already stopped above, and everything
  // after this point costs either a query or a provider call. The
  // character budget is weighted, because the meter counts characters.
  const [perMinute, perDayChars] = await Promise.all([
    reunionTtsRateLimit.limit(user.id),
    reunionTtsCharsDailyLimit.limit(user.id, text.length),
  ]);
  if (!perMinute.success || !perDayChars.success) {
    // 429 rather than an error page. The client downgrades to the
    // browser's voice for the rest of the day and says nothing.
    return NextResponse.json(
      { ok: false, error: "voice_budget" },
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }

  const { data: membership, error: memberErr } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) {
    logger.error({ err: memberErr, treeId }, "reunion tts: membership lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  if (!(membership as { role?: string } | null)?.role) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  // Server-side, always. The client sends a mode it read from a prop, and
  // a prop is a suggestion: the only copy of this decision that can spend
  // money is the row.
  const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);
  if (!settings.reunionEnabled || settings.reunionVoice !== "elevenlabs") {
    return NextResponse.json({ ok: false, error: "voice_disabled" }, { status: 403 });
  }

  const voiceId = voiceIdFor(locale, gender);
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey || !voiceId) {
    // Not an error the visitor caused and not one they can fix. The
    // client hears a non-2xx and drops to the browser's voice.
    logger.warn({ treeId, hasKey: !!apiKey, hasVoice: !!voiceId }, "reunion tts: not configured");
    return NextResponse.json({ ok: false, error: "voice_unavailable" }, { status: 503 });
  }

  // Fail closed, BEFORE any spend and before the character budget is
  // touched: an unmetered call is worse than a missing one.
  if (!(await spendGuardAvailable())) {
    return NextResponse.json({ ok: false, error: "voice_unavailable" }, { status: 503 });
  }

  try {
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "content-type": "application/json",
          accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL,
          voice_settings: {
            // Higher stability than the default: an ancestor whose
            // delivery wanders between sentences reads as a machine
            // having a bad day. Style at zero for the same reason —
            // the drama belongs in the words, not the reading.
            stability: 0.55,
            similarity_boost: 0.75,
            style: 0,
            use_speaker_boost: true,
          },
        }),
      }
    );

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => "");
      logger.warn(
        { treeId, status: upstream.status, detail: detail.slice(0, 300) },
        "reunion tts: provider refused"
      );
      return NextResponse.json({ ok: false, error: "voice_unavailable" }, { status: 502 });
    }

    logger.info({ treeId, chars: text.length, locale }, "reunion tts");

    // Streamed straight through rather than buffered: the audio starts
    // playing while the tail is still arriving, which is most of the
    // reason to pay for this engine at all.
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        // Never cached anywhere: this is a reply in a conversation the
        // app has promised not to keep.
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    logger.error({ err, treeId }, "reunion tts: provider call failed");
    return NextResponse.json({ ok: false, error: "voice_unavailable" }, { status: 502 });
  }
}
