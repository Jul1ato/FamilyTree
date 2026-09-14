import { resolveLocale } from "@/lib/i18n/locales";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { reunionStreamSessionRateLimit } from "@/lib/ratelimit";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { reunionEligible } from "@/lib/ai/reunion";
import { voiceIdFor } from "@/lib/ai/reunion-server";
import {
  acquireLock,
  forget,
  recallJson,
  refundDailyBudget,
  releaseLock,
  rememberJson,
  spendDailyBudget,
  spendGuardAvailable,
} from "@/lib/ai/spend-guard";
import logger from "@/lib/logger";

// Layer 2 — the moving portrait, and the most expensive thing in this
// plan. Every design decision below is about one of two properties.
//
// PROPERTY ONE: the provider key never leaves the server, and neither do
// its stream ids. All WebRTC signalling is relayed through this route,
// which is why it exists at all — the browser could talk to D-ID
// directly, but only by holding the key. The client is handed one opaque
// `sessionKey` we minted; the mapping from that to a D-ID stream lives in
// Redis and is checked against the caller's session on every action.
//
// PROPERTY TWO: the bill has a hard ceiling that does not depend on the
// client behaving. Three independent stops, because a per-minute meter
// driven by a browser tab is exactly the shape of an unbounded bill:
//
//   * a per-user LOCK, so one account cannot open five streams at once;
//   * a per-tree daily MINUTE BUDGET, spent up front, never on credit;
//   * a five-minute binding TTL that is NEVER RENEWED — when it expires
//     the session is simply over, whatever the tab thinks.
//
// The binding TTL is the one that actually saves us, because it is the
// only stop that survives a tab being closed mid-stream, a laptop lid
// going down, or a client that stops calling `close`.
//
// ── Provider status ──────────────────────────────────────────────────
// D-ID's Talks Streams API is live but marked LEGACY. Before this is
// switched on for a real tree, somebody has to re-check three things at
// the provider: whether a sunset date now exists (if so, move to Agents
// Streams in bring-your-own-text mode — the SDP/ICE shape is the same, so
// it is a swap inside `didFetch` and not a redesign), current per-minute
// pricing, and D-ID's own server-side idle timeout, which together with
// the stops above is what actually bounds the worst case. That check is
// deliberately not encoded here. Until it happens the feature is off by
// construction: reunion_face defaults to 'portrait' and DID_API_KEY is
// unset, so this route answers 503 and the still portrait plays.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hard stop. The client mirrors it; this is the copy that matters. */
const SESSION_TTL_S = 330;
/** Minutes charged against the tree's day, up front, per session start. */
const MINUTES_PER_SESSION = 5;
const MINUTES_PER_DAY = 30;
/** How long D-ID may fetch the portrait for. */
const SOURCE_URL_TTL_S = 300;
const MAX_SPEAK_CHARS = 1200;

const DID_BASE = "https://api.d-id.com";

interface Binding {
  userId: string;
  treeId: string;
  personId: string;
  didStreamId: string;
  didSessionId: string;
  /**
   * Recorded at create time so `speak` can pick the SAME voice Layer 1
   * would have picked. Both are resolved from the person and the reply
   * language, and neither is available on a later action — a `speak`
   * call carries only a session key and a sentence — so they are stored
   * with the binding rather than re-derived from nothing.
   */
  locale: "nl" | "en" | "pl";
  gender: string;
  /**
   * Epoch ms at create. The whole five minutes are charged up front (an
   * unbounded last session of the day is exactly what the budget exists
   * to prevent), and this is what lets a clean close hand back the part
   * that was never used.
   */
  createdAt: number;
}

const bindingKey = (sessionKey: string) => `reunion-stream:${sessionKey}`;
const lockKey = (userId: string) => `reunion-stream-lock:${userId}`;
const budgetKey = (treeId: string) => `reunion-stream-min:${treeId}`;

interface Body {
  action?: unknown;
  sessionKey?: unknown;
  personId?: unknown;
  answer?: unknown;
  candidate?: unknown;
  sdpMid?: unknown;
  sdpMLineIndex?: unknown;
  text?: unknown;
  locale?: unknown;
}

async function didFetch(
  path: string,
  init: { method: string; body?: unknown }
): Promise<Response> {
  const key = process.env.DID_API_KEY;
  if (!key) throw new Error("DID_API_KEY is not set");
  return fetch(`${DID_BASE}${path}`, {
    method: init.method,
    headers: {
      // D-ID takes a base64 "email:key" pair as Basic auth. Keys issued
      // through their console are already in that form, so it is passed
      // through rather than re-encoded here.
      Authorization: `Basic ${key}`,
      "content-type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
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

  const parsed = await readJsonCapped<Body>(req, 65_536);
  if (!parsed.ok) return parsed.response;
  const action = parsed.data.action;
  if (
    action !== "create" &&
    action !== "sdp" &&
    action !== "ice" &&
    action !== "speak" &&
    action !== "close"
  ) {
    return NextResponse.json({ ok: false, error: "bad_action" }, { status: 400 });
  }

  // The full guard stack runs for EVERY action, including the ones that
  // "only" relay an ICE candidate. The Redis binding is an additional
  // anti-hijack check on top of the session, never a substitute for it —
  // an unauthenticated relay is still a relay somebody else is paying for.
  const db = await createSupabaseServerClient();
  await ensureFreshSession(db as unknown as SupabaseClient);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!(membership as { role?: string } | null)?.role) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  if (action === "create") {
    return handleCreate(req, db as unknown as SupabaseClient, treeId, user.id, parsed.data);
  }

  // Everything else needs a binding that belongs to this session.
  const sessionKey =
    typeof parsed.data.sessionKey === "string" && UUID_RE.test(parsed.data.sessionKey)
      ? parsed.data.sessionKey
      : null;
  if (!sessionKey) {
    return NextResponse.json({ ok: false, error: "bad_session" }, { status: 400 });
  }
  const binding = await recallJson<Binding>(bindingKey(sessionKey));
  if (!binding || binding.userId !== user.id || binding.treeId !== treeId) {
    // Also the normal end of a session: the TTL expired. Same answer
    // either way — the client tears down to the still portrait.
    return NextResponse.json({ ok: false, error: "no_session" }, { status: 404 });
  }

  switch (action) {
    case "sdp":
      return relay(
        `/talks/streams/${binding.didStreamId}/sdp`,
        { answer: parsed.data.answer, session_id: binding.didSessionId },
        treeId
      );
    case "ice":
      return relay(
        `/talks/streams/${binding.didStreamId}/ice`,
        {
          candidate: parsed.data.candidate,
          sdpMid: parsed.data.sdpMid,
          sdpMLineIndex: parsed.data.sdpMLineIndex,
          session_id: binding.didSessionId,
        },
        treeId
      );
    case "speak": {
      const text =
        typeof parsed.data.text === "string"
          ? parsed.data.text.trim().slice(0, MAX_SPEAK_CHARS)
          : "";
      if (!text) {
        return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
      }
      const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);
      if (settings.reunionFace !== "stream") {
        return NextResponse.json({ ok: false, error: "face_disabled" }, { status: 403 });
      }
      return relay(
        `/talks/streams/${binding.didStreamId}`,
        {
          script: {
            type: "text",
            input: text,
            provider: didVoiceProvider(settings.reunionVoice, binding),
          },
          session_id: binding.didSessionId,
        },
        treeId
      );
    }
    case "close": {
      await didFetch(`/talks/streams/${binding.didStreamId}`, {
        method: "DELETE",
        body: { session_id: binding.didSessionId },
      }).catch(() => {
        // The TTL closes it at the provider anyway. A failed delete
        // costs the tail of one session, not an open-ended stream.
      });
      // Hand back the minutes that were charged and never used.
      //
      // Without this the budget measures SESSIONS, not minutes, and the
      // client reopens a stream after ninety seconds of silence — so a
      // thoughtful conversation with six pauses in it would spend a
      // tree's entire thirty-minute day on about ten minutes of actual
      // streaming. Whole minutes only, always rounding the charge UP, and
      // only on a clean close: a tab that simply dies keeps the full five,
      // which is the conservative direction and the one we want.
      const ranMs = binding.createdAt > 0 ? Date.now() - binding.createdAt : 0;
      const usedMinutes = Math.min(
        MINUTES_PER_SESSION,
        Math.max(1, Math.ceil(ranMs / 60_000))
      );
      const unused = MINUTES_PER_SESSION - usedMinutes;
      await Promise.all([
        forget(bindingKey(sessionKey)),
        releaseLock(lockKey(user.id)),
        unused > 0
          ? refundDailyBudget(budgetKey(treeId), unused)
          : Promise.resolve(),
      ]);
      logger.info({ treeId, usedMinutes, refunded: unused }, "reunion stream stop");
      return NextResponse.json({ ok: true });
    }
  }
}

/**
 * Which voice the moving portrait uses.
 *
 * Matched to the tree's own voice setting so the face and the audio don't
 * come from two different people — a tree paying for ElevenLabs hears
 * ElevenLabs here too, and everyone else gets D-ID's bundled Microsoft
 * voices, which cost nothing extra.
 */
function didVoiceProvider(voice: string, binding: Binding): Record<string, string> {
  if (voice === "elevenlabs") {
    // The same (locale, recorded gender) lookup Layer 1 uses, with
    // REUNION_VOICE_DEFAULT as its own last fallback. A single
    // deployment-wide voice here meant a grandmother's moving portrait
    // could speak in her brother's voice the moment the face layer came
    // up — the two layers have to be the same person or neither is.
    const voiceId = voiceIdFor(binding.locale, binding.gender);
    if (voiceId) return { type: "elevenlabs", voice_id: voiceId };
  }
  return { type: "microsoft" };
}

async function relay(
  path: string,
  body: unknown,
  treeId: string
): Promise<NextResponse> {
  try {
    const res = await didFetch(path, { method: "POST", body });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      logger.warn(
        { treeId, path, status: res.status, detail: detail.slice(0, 300) },
        "reunion stream: provider refused"
      );
      return NextResponse.json({ ok: false, error: "stream_failed" }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, treeId, path }, "reunion stream: relay failed");
    return NextResponse.json({ ok: false, error: "stream_failed" }, { status: 502 });
  }
}

async function handleCreate(
  req: NextRequest,
  db: SupabaseClient,
  treeId: string,
  userId: string,
  body: Body
): Promise<NextResponse> {
  const personId =
    typeof body.personId === "string" && UUID_RE.test(body.personId)
      ? body.personId
      : null;
  if (!personId) {
    return NextResponse.json({ ok: false, error: "bad_person" }, { status: 400 });
  }
  // Same defaulting as every other route that takes a locale in the body.
  const locale: "nl" | "en" | "pl" = resolveLocale(body.locale);

  const settings = await fetchTreeAiSettings(db, treeId);
  if (!settings.reunionEnabled || settings.reunionFace !== "stream") {
    return NextResponse.json({ ok: false, error: "face_disabled" }, { status: 403 });
  }
  if (!process.env.DID_API_KEY) {
    return NextResponse.json({ ok: false, error: "face_unavailable" }, { status: 503 });
  }

  // Fail closed before anything is spent, signed or started.
  if (!(await spendGuardAvailable())) {
    return NextResponse.json({ ok: false, error: "face_unavailable" }, { status: 503 });
  }

  const starts = await reunionStreamSessionRateLimit.limit(userId);
  if (!starts.success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "600" } }
    );
  }

  // One live stream per person. The TTL on the lock matches the session's
  // so a tab that dies never locks its owner out for longer than the
  // session would have run anyway.
  if (!(await acquireLock(lockKey(userId), SESSION_TTL_S))) {
    return NextResponse.json({ ok: false, error: "stream_busy" }, { status: 409 });
  }

  // Charged UP FRONT, for the whole session, before a single frame is
  // rendered. Charging as it runs would mean the last session of the day
  // is unbounded, which is precisely the case this budget exists for.
  if (!(await spendDailyBudget(budgetKey(treeId), MINUTES_PER_SESSION, MINUTES_PER_DAY))) {
    await releaseLock(lockKey(userId));
    return NextResponse.json({ ok: false, error: "face_budget" }, { status: 429 });
  }

  const fail = async (status: number, error: string) => {
    await Promise.all([
      releaseLock(lockKey(userId)),
      refundDailyBudget(budgetKey(treeId), MINUTES_PER_SESSION),
    ]);
    return NextResponse.json({ ok: false, error }, { status });
  };

  // Eligibility, through the payload RPC — same reasoning as the chat
  // route: persons_select has no hidden conjunct, so a direct select
  // would send a hidden person's face to a third party.
  let person;
  try {
    const payload = await fetchRawPayload(db, treeId, false);
    person = buildIndexes(payload).personById.get(personId);
  } catch (err) {
    logger.error({ err, treeId }, "reunion stream: payload fetch failed");
    return fail(500, "query_failed");
  }
  if (!person) return fail(404, "not_found");
  if (!reunionEligible(person)) return fail(422, "not_eligible");

  const sourceUrl = await signPortraitUrl(db, treeId, personId, person.avatarPath);
  if (!sourceUrl) return fail(422, "no_portrait");

  try {
    const res = await didFetch("/talks/streams", {
      method: "POST",
      body: { source_url: sourceUrl },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      logger.warn(
        { treeId, status: res.status, detail: detail.slice(0, 300) },
        "reunion stream: create refused"
      );
      return fail(502, "stream_failed");
    }
    const created = (await res.json()) as {
      id?: string;
      session_id?: string;
      offer?: RTCSessionDescriptionInit;
      ice_servers?: unknown;
    };
    if (!created.id || !created.session_id || !created.offer) {
      // A 200 we cannot use is still a stream that exists and bills by
      // the minute at the provider. Kill it before giving up, or its id
      // dies with this request and nothing can ever close it — the same
      // reasoning as the !stored branch below.
      if (created.id && created.session_id) {
        await didFetch(`/talks/streams/${created.id}`, {
          method: "DELETE",
          body: { session_id: created.session_id },
        }).catch(() => {});
      }
      return fail(502, "stream_failed");
    }

    const sessionKey = crypto.randomUUID();
    const stored = await rememberJson<Binding>(
      bindingKey(sessionKey),
      {
        userId,
        treeId,
        personId,
        didStreamId: created.id,
        didSessionId: created.session_id,
        locale,
        gender: person.gender,
        createdAt: Date.now(),
      },
      // No renewal, anywhere. This is the hard stop.
      SESSION_TTL_S
    );
    if (!stored) {
      // Redis went down between the guard and here. Kill the stream we
      // just started rather than leaving one nobody can close.
      await didFetch(`/talks/streams/${created.id}`, {
        method: "DELETE",
        body: { session_id: created.session_id },
      }).catch(() => {});
      return fail(503, "face_unavailable");
    }

    logger.info({ treeId, minutes: MINUTES_PER_SESSION }, "reunion stream start");
    return NextResponse.json({
      ok: true,
      sessionKey,
      offer: created.offer,
      iceServers: created.ice_servers ?? [],
    });
  } catch (err) {
    logger.error({ err, treeId }, "reunion stream: create failed");
    return fail(502, "stream_failed");
  }
}

/**
 * A five-minute signed URL for the face — the exact moment a family's
 * photograph leaves our infrastructure, which is why the interstitial
 * names D-ID every session this mode is on.
 *
 * The gallery is preferred over the avatar, and a colourised variant over
 * the original: D-ID animates what it is given, and it is given the best
 * available copy. The row is read with the CALLER'S client, so a hidden
 * person's photograph is not reachable here either.
 */
async function signPortraitUrl(
  db: SupabaseClient,
  treeId: string,
  personId: string,
  avatarPath: string | null
): Promise<string | null> {
  const sv = serviceSupabase();

  const { data: photo } = await db
    .from("person_photos")
    .select("storage_path, color_path")
    .eq("tree_id", treeId)
    .eq("person_id", personId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const row = photo as { storage_path?: string; color_path?: string | null } | null;
  const galleryPath = row?.color_path || row?.storage_path || null;
  if (galleryPath) {
    const { data } = await sv.storage
      .from("person-photos")
      .createSignedUrl(galleryPath, SOURCE_URL_TTL_S);
    if (data?.signedUrl) return data.signedUrl;
  }

  if (avatarPath) {
    const { data } = await sv.storage
      .from("person-avatars")
      .createSignedUrl(avatarPath, SOURCE_URL_TTL_S);
    if (data?.signedUrl) return data.signedUrl;
  }

  return null;
}
