import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import { colorizeRateLimit, colorizeDailyRateLimit } from "@/lib/ratelimit";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { forget, recallJson, rememberJson, spendGuardAvailable } from "@/lib/ai/spend-guard";
import logger from "@/lib/logger";

// "In kleur" — a black-and-white photograph, colourised once and kept.
//
// The rule that shapes every line here: the derivative is ADDITIVE. The
// original object is never rewritten, never replaced, never deleted to
// make room. A colourisation is a second file and a pointer column; if it
// is wrong, or ugly, or the family simply prefers the original, deleting
// it costs nothing and loses nothing. Inferred colour is imagination, not
// record — which is why every view of it carries a badge, and why it
// could never be allowed to overwrite the thing it was inferred from.
//
// Cached forever on the row. The second request for a photo returns the
// stored path and never reaches the provider, which is what makes a
// generous rate limit safe: the realistic worst case is one family
// working through one genuinely large gallery, once.
//
// Lives under /ai/ rather than beside the other photo routes for two
// reasons: it IS an outside-AI call, and the middleware's AUTH_REFRESH_SKIP
// regex already covers /api/trees/{id}/ai/ — so it needs no middleware
// change to answer 401 in-route instead of 307-ing to /login.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long the provider may fetch the original for. */
const SOURCE_URL_TTL_S = 600;
/**
 * Seconds to hold the connection open waiting for the model. Well inside
 * maxDuration=60, with room left for the download and the upload — the
 * two things that happen AFTER the wait and would otherwise be the part
 * that gets cut off.
 */
const SYNC_WAIT_S = 40;
/** The bucket's own limit. A DDColor PNG at 1600px can genuinely exceed it. */
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** How long a still-running prediction is remembered for polling. */
const PENDING_TTL_S = 600;
/**
 * How long a single prediction may stay in flight before the route gives
 * up on it.
 *
 * Shorter than PENDING_TTL_S on purpose. Without a deadline, a prediction
 * that never finishes keeps answering `{pending: true}` until the Redis
 * key expires — and because that key is also the concurrency dedupe, it
 * blocks every retry for the whole ten minutes. Three minutes is many
 * times DDColor's normal few seconds, so anything past it is stuck rather
 * than slow. Retrying is safe: the conditional row write makes a second
 * attempt idempotent, and a duplicated $0.003 is not a real cost.
 */
const PREDICTION_DEADLINE_MS = 180_000;

const REPLICATE_MODEL = process.env.REPLICATE_COLORIZE_MODEL || "piddnad/ddcolor";

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
};

const pendingKey = (photoId: string) => `colorize:${photoId}`;

interface Body {
  photoId?: unknown;
}

interface PhotoRow {
  id: string;
  person_id: string;
  storage_path: string;
  color_path: string | null;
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

  const parsed = await readJsonCapped<Body>(req, 4_096);
  if (!parsed.ok) return parsed.response;
  const photoId =
    typeof parsed.data.photoId === "string" && UUID_RE.test(parsed.data.photoId)
      ? parsed.data.photoId
      : null;
  if (!photoId) {
    return NextResponse.json({ ok: false, error: "bad_photo" }, { status: 400 });
  }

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
  const role = (membership as { role?: string } | null)?.role;
  if (!role) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  // Editors and up trigger; everyone sees the result. Storage RLS would
  // refuse a viewer's upload anyway — this makes the refusal a sentence
  // rather than a 42501 from the middle of a provider call we already
  // paid for.
  if (role !== "owner" && role !== "admin" && role !== "editor") {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);
  if (!settings.colorizeEnabled) {
    return NextResponse.json({ ok: false, error: "colorize_disabled" }, { status: 403 });
  }

  // The row is read with the CALLER'S client. person_photos_select carries
  // medical_person_visible(), so a hidden person's photograph is simply
  // not there for anyone who cannot see them — no separate check needed,
  // and no way to colourise (and therefore expose) one by id.
  const { data, error } = await db
    .from("person_photos")
    .select("id, person_id, storage_path, color_path")
    .eq("tree_id", treeId)
    .eq("id", photoId)
    .maybeSingle();
  if (error) {
    logger.error({ err: error, treeId }, "colorize: photo lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const photo = data as PhotoRow | null;
  if (!photo) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  // Already done. No provider call, ever again — this is the whole
  // economics of the feature.
  if (photo.color_path) {
    // Logged, because "the second request never reaches the provider" is
    // the economics of this whole feature and an unlogged cache hit is
    // indistinguishable from a request that never happened.
    logger.info({ treeId, photoId, cached: true }, "colorize");
    return NextResponse.json({ ok: true, colorPath: photo.color_path });
  }

  const apiToken = process.env.REPLICATE_API_TOKEN;
  if (!apiToken) {
    return NextResponse.json({ ok: false, error: "colorize_unavailable" }, { status: 503 });
  }
  if (!(await spendGuardAvailable())) {
    return NextResponse.json({ ok: false, error: "colorize_unavailable" }, { status: 503 });
  }

  // A prediction already in flight for this photo — either this tab
  // polling, or a second person who pressed the same button. The key
  // doubles as the concurrency dedupe, which is why it is keyed by photo
  // rather than by user.
  const pending = await recallJson<{ id: string; startedAt?: number }>(
    pendingKey(photoId)
  );
  if (pending?.id) {
    return finishFromPrediction(db as unknown as SupabaseClient, {
      treeId,
      photo,
      predictionId: pending.id,
      startedAt: pending.startedAt ?? 0,
      apiToken,
    });
  }

  const [perMinute, perDay] = await Promise.all([
    colorizeRateLimit.limit(user.id),
    colorizeDailyRateLimit.limit(treeId),
  ]);
  if (!perMinute.success || !perDay.success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const sv = serviceSupabase();
  const { data: signed } = await sv.storage
    .from("person-photos")
    .createSignedUrl(photo.storage_path, SOURCE_URL_TTL_S);
  if (!signed?.signedUrl) {
    logger.error({ treeId, photoId }, "colorize: could not sign the original");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  const startedAt = Date.now();
  try {
    // Prefer: wait — the model usually answers in a few seconds and a
    // synchronous reply means the UI can crossfade immediately, which is
    // the product moment. When it doesn't, the prediction id is
    // remembered and the client polls this same route.
    const res = await fetch(
      `https://api.replicate.com/v1/models/${REPLICATE_MODEL}/predictions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "content-type": "application/json",
          Prefer: `wait=${SYNC_WAIT_S}`,
        },
        body: JSON.stringify({ input: { image: signed.signedUrl } }),
      }
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      logger.warn(
        { treeId, status: res.status, detail: detail.slice(0, 300) },
        "colorize: provider refused"
      );
      return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
    }
    const prediction = (await res.json()) as {
      id?: string;
      status?: string;
      output?: unknown;
    };

    if (prediction.status === "succeeded") {
      return storeOutput(db as unknown as SupabaseClient, {
        treeId,
        photo,
        output: prediction.output,
        startedAt,
      });
    }
    if (prediction.status === "failed" || prediction.status === "canceled") {
      return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
    }
    if (!prediction.id) {
      return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
    }
    await rememberJson(
      pendingKey(photoId),
      { id: prediction.id, startedAt: startedAt },
      PENDING_TTL_S
    );
    return NextResponse.json({ ok: true, pending: true });
  } catch (err) {
    logger.error({ err, treeId, photoId }, "colorize: provider call failed");
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }
}

/** A poll: read the prediction we already paid for, and finish the job. */
async function finishFromPrediction(
  db: SupabaseClient,
  ctx: {
    treeId: string;
    photo: PhotoRow;
    predictionId: string;
    /** When the prediction was created, or 0 for one stored before this. */
    startedAt: number;
    apiToken: string;
  }
): Promise<NextResponse> {
  try {
    const res = await fetch(
      `https://api.replicate.com/v1/predictions/${ctx.predictionId}`,
      { headers: { Authorization: `Bearer ${ctx.apiToken}` }, cache: "no-store" }
    );
    if (!res.ok) {
      await forget(pendingKey(ctx.photo.id));
      return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
    }
    const prediction = (await res.json()) as { status?: string; output?: unknown };
    if (prediction.status === "succeeded") {
      await forget(pendingKey(ctx.photo.id));
      return storeOutput(db, {
        treeId: ctx.treeId,
        photo: ctx.photo,
        output: prediction.output,
        startedAt: ctx.startedAt,
      });
    }
    if (prediction.status === "failed" || prediction.status === "canceled") {
      await forget(pendingKey(ctx.photo.id));
      return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
    }
    // Still running, and past the point where "slow" stops being a
    // plausible explanation. Drop the pending key as well as answering,
    // because that key is the concurrency dedupe: leaving it in place
    // would block every retry until it expired on its own.
    if (ctx.startedAt > 0 && Date.now() - ctx.startedAt > PREDICTION_DEADLINE_MS) {
      // Cancel it at the provider first. This is the exact moment we
      // decide its output will never be used, and after the pending key
      // is dropped nothing in this system holds its id — so a hung
      // prediction would keep burning GPU seconds with no way left to
      // stop it, and a retry would start a second one beside it.
      await fetch(
        `https://api.replicate.com/v1/predictions/${ctx.predictionId}/cancel`,
        { method: "POST", headers: { Authorization: `Bearer ${ctx.apiToken}` } }
      ).catch(() => {});
      await forget(pendingKey(ctx.photo.id));
      logger.warn(
        { treeId: ctx.treeId, photoId: ctx.photo.id, ms: Date.now() - ctx.startedAt },
        "colorize: prediction deadline passed"
      );
      return NextResponse.json(
        { ok: false, error: "colorize_timeout" },
        { status: 504 }
      );
    }
    return NextResponse.json({ ok: true, pending: true });
  } catch (err) {
    logger.error({ err, treeId: ctx.treeId }, "colorize: poll failed");
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }
}

/** Replicate returns a URL, or an array of them. Take the first. */
function firstOutputUrl(output: unknown): string | null {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    const first = output.find((v) => typeof v === "string");
    return typeof first === "string" ? first : null;
  }
  return null;
}

/**
 * Download the result, put it in the bucket beside the original, and
 * point the row at it — in that order, and never touching the original.
 */
async function storeOutput(
  db: SupabaseClient,
  ctx: { treeId: string; photo: PhotoRow; output: unknown; startedAt: number }
): Promise<NextResponse> {
  const url = firstOutputUrl(ctx.output);
  if (!url) {
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }

  const res = await fetch(url);
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }

  // Content-Type, never the file extension in the URL. The bucket's mime
  // allowlist is enforced on what we declare, so declaring something we
  // inferred from a string a third party chose is how an upload starts
  // failing six months from now for no visible reason.
  const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  const ext = EXT_BY_MIME[contentType];
  if (!ext) {
    logger.warn({ contentType }, "colorize: unexpected output type");
    return NextResponse.json(
      { ok: false, error: "colorize_bad_type" },
      { status: 422 }
    );
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_OUTPUT_BYTES) {
    // The bucket would refuse it anyway; saying so plainly beats a
    // storage error nobody can read. Real risk, not theoretical — a
    // colourised PNG at 1600px lands between 3 and 6 MB.
    return NextResponse.json(
      { ok: false, error: "colorize_output_too_large" },
      { status: 422 }
    );
  }

  // Deterministic name: original + suffix. That determinism is what lets
  // the person-delete purge remove derivatives it has no row for.
  const colorPath = `${ctx.photo.storage_path}.color.${ext}`;

  // Uploaded with the USER'S client on purpose (actions.ts:2668 does the
  // same for gallery uploads): storage RLS then enforces the role and the
  // folder pair, so the bucket's own rules apply rather than a service
  // key's absence of them.
  const { error: uploadErr } = await db.storage
    .from("person-photos")
    .upload(colorPath, bytes, { contentType, upsert: true });
  if (uploadErr) {
    logger.error({ err: uploadErr, colorPath }, "colorize: upload failed");
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }

  // Conditional: only if nobody else got there first. Two people pressing
  // the button at the same moment must not leave two objects with one row
  // pointing at one of them.
  const { data: updated, error: updateErr } = await db
    .from("person_photos")
    .update({ color_path: colorPath })
    .eq("id", ctx.photo.id)
    .is("color_path", null)
    .select("color_path");
  if (updateErr) {
    logger.error({ err: updateErr }, "colorize: row update failed");
    return NextResponse.json({ ok: false, error: "colorize_failed" }, { status: 502 });
  }

  if (!updated || updated.length === 0) {
    // Somebody else won. Read their path BEFORE deciding what to delete,
    // because the derivative's name is deterministic: two racing requests
    // for the same photo that got the same output type computed the same
    // colorPath and uploaded with upsert, so there is only ONE object and
    // it is the one the winner's row now points at. Deleting "ours" here
    // unconditionally would delete theirs, leaving a row that claims a
    // colourisation exists over an object that no longer does — and
    // because the row is non-null, nothing would ever regenerate it.
    const { data: winner } = await db
      .from("person_photos")
      .select("color_path")
      .eq("id", ctx.photo.id)
      .maybeSingle();
    const path = (winner as { color_path?: string } | null)?.color_path ?? null;
    // Only when our upload really is a separate, unreferenced object —
    // a different output type, or a row that vanished under us. Billable
    // bytes nothing can reach.
    if (path !== colorPath) {
      await db.storage.from("person-photos").remove([colorPath]);
    }
    return NextResponse.json({ ok: true, colorPath: path });
  }

  logger.info(
    {
      treeId: ctx.treeId,
      photoId: ctx.photo.id,
      cached: false,
      ms: ctx.startedAt > 0 ? Date.now() - ctx.startedAt : null,
      bytes: bytes.byteLength,
      ext,
    },
    "colorize"
  );
  return NextResponse.json({ ok: true, colorPath });
}
