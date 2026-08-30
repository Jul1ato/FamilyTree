import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rejectCrossSite, readJsonCapped } from "@/lib/api/csrf";
import {
  model3dGenerateRateLimit,
  model3dGenerateDailyRateLimit,
} from "@/lib/ratelimit";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { fetchRawPayload } from "@/lib/tree/fetch";
import { buildIndexes } from "@/lib/tree/indexes";
import { reunionEligible } from "@/lib/ai/reunion";
import { model3dCallbackToken, modelPaths, isModelStale } from "@/lib/ai/model3d";
import { appOrigin } from "@/lib/app-origin";
import logger from "@/lib/logger";

// Generate a 3D head (Weerzien Phase E, generation tier).
//
// The colorize route's shape — trigger the provider, never wait for it —
// with Modal in Replicate's seat and a callback in the poll's. This
// route's whole job is to queue honestly and hand the pipeline exactly
// the capabilities it needs, and not one more:
//
//  * a signed READ url for the source photo (1 hour),
//  * two signed UPLOAD urls for the artifacts (Supabase fixes their TTL
//    at 2 hours), minted onto FRESH epoch-stamped paths, and
//  * an HMAC token bound to (row, path) — so the callback can finish
//    this one attempt and can do nothing else.
//
// The Supabase service-role key never leaves this process. Modal gets
// URLs and a token, all of which expire or are single-purpose.
//
// The epoch in the filename is the attempt's nonce: a Regenerate mints a
// new path, so a straggler callback from the superseded run no longer
// matches the row and is answered `stale` (see the callback route).
//
// Lives under /ai/ so the middleware's AUTH_REFRESH_SKIP regex covers it
// — 401s answer in-route instead of 307-ing to /login.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long Modal may fetch the source photo for. */
const SOURCE_URL_TTL_S = 3600;
/** How long this route waits for Modal to accept the job. */
const TRIGGER_TIMEOUT_MS = 15_000;

interface Body {
  personId?: unknown;
  /** Optional gallery photo to build from; defaults to the first. */
  photoId?: unknown;
}

interface ModelRow {
  id: string;
  status: string;
  updated_at: string | null;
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
  const personId =
    typeof parsed.data.personId === "string" && UUID_RE.test(parsed.data.personId)
      ? parsed.data.personId
      : null;
  if (!personId) {
    return NextResponse.json({ ok: false, error: "bad_person" }, { status: 400 });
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

  // The privacy tier, checked with the caller's own client — the exact
  // predicate person_models' write policies use (lib/export/access.ts
  // reasons through why there is no owner_id fallback). A 3D likeness of
  // the dead is a privacy decision, not routine editing.
  const { data: mayManage, error: rpcErr } = await db.rpc("can_manage_privacy", {
    t: treeId,
  });
  if (rpcErr || mayManage !== true) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);
  if (!settings.reunionEnabled) {
    return NextResponse.json({ ok: false, error: "disabled" }, { status: 403 });
  }

  // The person is resolved through the payload RPC, never by selecting
  // from `persons` — the chat route's doctrine, for the chat route's
  // reason: persons_select has no hidden conjunct, so this is the only
  // gate between a guessed id and a hidden person's likeness.
  let payload;
  try {
    payload = await fetchRawPayload(db as unknown as SupabaseClient, treeId, false);
  } catch (err) {
    logger.error({ err, treeId }, "model3d generate: payload fetch failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const person = buildIndexes(payload).personById.get(personId);
  if (!person) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  if (!reunionEligible(person)) {
    return NextResponse.json({ ok: false, error: "not_eligible" }, { status: 422 });
  }

  // The anchor photo: the caller's pick from the gallery, or the first
  // photo when they didn't pick (the one every other surface leads
  // with). Either way the row is read with the CALLER's client and
  // pinned to (tree, person), so person_photos_select's visibility
  // conjunct decides existence and a guessed id from another person
  // simply isn't there.
  const chosenPhotoId =
    typeof parsed.data.photoId === "string" && UUID_RE.test(parsed.data.photoId)
      ? parsed.data.photoId
      : null;
  let photoQuery = db
    .from("person_photos")
    .select("id, storage_path")
    .eq("tree_id", treeId)
    .eq("person_id", personId);
  photoQuery = chosenPhotoId
    ? photoQuery.eq("id", chosenPhotoId)
    : photoQuery
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
  const { data: photoRow, error: photoErr } = await photoQuery
    .limit(1)
    .maybeSingle();
  if (photoErr) {
    logger.error({ err: photoErr, treeId }, "model3d generate: photo lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const photo = photoRow as { id: string; storage_path: string } | null;
  if (!photo) {
    return NextResponse.json({ ok: false, error: "no_photo" }, { status: 422 });
  }

  // In-flight check BEFORE the rate limits: a poll-happy tab answering
  // 409 must not eat the budget a real generation needs.
  const { data: existingRow, error: rowErr } = await db
    .from("person_models")
    .select("id, status, updated_at")
    .eq("tree_id", treeId)
    .eq("person_id", personId)
    .maybeSingle();
  if (rowErr) {
    logger.error({ err: rowErr, treeId }, "model3d generate: row lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const existing = existingRow as ModelRow | null;
  if (
    existing &&
    (existing.status === "queued" || existing.status === "processing") &&
    !isModelStale(existing.status, existing.updated_at)
  ) {
    return NextResponse.json(
      { ok: false, error: "already_running" },
      { status: 409 }
    );
  }

  const [perMinute, perDay] = await Promise.all([
    model3dGenerateRateLimit.limit(user.id),
    model3dGenerateDailyRateLimit.limit(treeId),
  ]);
  if (!perMinute.success || !perDay.success) {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const modalUrl = process.env.MODAL_MODEL3D_URL;
  const modalToken = process.env.MODAL_MODEL3D_TOKEN;
  if (!modalUrl || !modalToken || !process.env.MODEL3D_CALLBACK_SECRET) {
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  // Queue the row with the CALLER's client, so person_models' RLS is the
  // authority on who may do this — the rpc check above just made the
  // refusal a sentence instead of a 42501.
  const epoch = Date.now();
  const paths = modelPaths(treeId, personId, epoch);
  const queuedFields = {
    status: "queued", // the column DEFAULTs to 'ready'; never rely on it
    storage_path: paths.model,
    preview_path: null,
    prediction_id: null,
    error: null,
    source_photo_ids: [photo.id],
    created_by: user.id,
  };
  let rowId: string;
  if (existing) {
    // Optimistic concurrency: the row must not have moved since we read
    // it. Two admins double-clicking race here; exactly one wins.
    const { data: updated, error: updateErr } = await db
      .from("person_models")
      .update(queuedFields)
      .eq("id", existing.id)
      .eq("updated_at", existing.updated_at)
      .select("id");
    if (updateErr) {
      logger.error({ err: updateErr, treeId }, "model3d generate: queue update failed");
      return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { ok: false, error: "already_running" },
        { status: 409 }
      );
    }
    rowId = existing.id;
  } else {
    const { data: inserted, error: insertErr } = await db
      .from("person_models")
      .insert({ tree_id: treeId, person_id: personId, ...queuedFields })
      .select("id")
      .maybeSingle();
    if (insertErr) {
      // 23505 on the (tree_id, person_id) unique: someone else queued in
      // the gap between our read and our insert.
      if ((insertErr as { code?: string }).code === "23505") {
        return NextResponse.json(
          { ok: false, error: "already_running" },
          { status: 409 }
        );
      }
      logger.error({ err: insertErr, treeId }, "model3d generate: queue insert failed");
      return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
    }
    rowId = (inserted as { id: string }).id;
  }

  // From here on a failure must not strand the row in 'queued' — flip it
  // to failed/trigger_failed so the UI offers Retry immediately instead
  // of after the 30-minute staleness window.
  const markTriggerFailed = async () => {
    await db
      .from("person_models")
      .update({ status: "failed", error: "trigger_failed" })
      .eq("id", rowId)
      .eq("storage_path", paths.model);
  };

  // The service role mints capabilities; it never touches rows here.
  const sv = serviceSupabase();
  const [{ data: sourceSigned }, { data: modelUpload }, { data: previewUpload }] =
    await Promise.all([
      sv.storage.from("person-photos").createSignedUrl(photo.storage_path, SOURCE_URL_TTL_S),
      sv.storage.from("person-models").createSignedUploadUrl(paths.model),
      sv.storage.from("person-models").createSignedUploadUrl(paths.preview),
    ]);
  if (!sourceSigned?.signedUrl || !modelUpload?.signedUrl || !previewUpload?.signedUrl) {
    logger.error({ treeId, personId }, "model3d generate: URL minting failed");
    await markTriggerFailed();
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  const callbackUrl = `${await appOrigin()}/api/trees/${treeId}/ai/reunion/model3d/callback`;
  const jobPayload = {
    job: { rowId, treeId, personId },
    source: { url: sourceSigned.signedUrl },
    uploads: {
      model: { signedUrl: modelUpload.signedUrl, path: paths.model },
      preview: { signedUrl: previewUpload.signedUrl, path: paths.preview },
    },
    callback: {
      url: callbackUrl,
      token: model3dCallbackToken(rowId, paths.model),
    },
    // Colorize is skipped only when the photo carries a real SPREAD of
    // hues (chroma std, YCbCr) — mean saturation was the first cut and
    // it misread sepia: Laurentia's tinted scan measured 0.353 "colour"
    // and came out of the pipeline still brown. Calibration: her sepia
    // scan 12.4, a neutral B&W 5.3, a genuinely colour photo 33.
    options: { motion: "Look_In_My_Eyes", colorSkipThreshold: 20 },
  };

  try {
    const res = await fetch(modalUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${modalToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(jobPayload),
      signal: AbortSignal.timeout(TRIGGER_TIMEOUT_MS),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      logger.error(
        { treeId, status: res.status, detail: detail.slice(0, 300) },
        "model3d generate: Modal refused the job"
      );
      await markTriggerFailed();
      return NextResponse.json({ ok: false, error: "trigger_failed" }, { status: 502 });
    }
    const accepted = (await res.json().catch(() => ({}))) as { callId?: string };
    if (typeof accepted.callId === "string" && accepted.callId) {
      // Best-effort bookkeeping; the callback carries the real progress.
      await db
        .from("person_models")
        .update({ prediction_id: accepted.callId })
        .eq("id", rowId)
        .eq("storage_path", paths.model);
    }
  } catch (err) {
    logger.error({ err, treeId }, "model3d generate: Modal call failed");
    await markTriggerFailed();
    return NextResponse.json({ ok: false, error: "trigger_failed" }, { status: 502 });
  }

  logger.info({ treeId, personId, rowId, epoch }, "model3d generation queued");
  return NextResponse.json({ ok: true, status: "queued" });
}
