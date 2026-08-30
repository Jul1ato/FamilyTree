import { NextResponse, type NextRequest } from "next/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { readJsonCapped } from "@/lib/api/csrf";
import {
  verifyModel3dCallbackToken,
  coerceModel3dError,
} from "@/lib/ai/model3d";
import logger from "@/lib/logger";

// The Modal pipeline reporting back — the only session-less write path
// in the 3D generation flow.
//
// No cookies arrive here, so the request's own HMAC token is the whole
// authority: minted by the generate route over (rowId, storagePath),
// verified before the database is touched. The storage path carries the
// attempt's epoch, which makes it the nonce — a callback from a
// superseded attempt still verifies (it WAS a real job), but its path no
// longer matches the row, and it is answered `stale` and changes
// nothing. No CSRF check on purpose: this is server-to-server, and the
// token is a stronger proof than an Origin header ever is.
//
// Sits under /ai/ so the middleware's AUTH_REFRESH_SKIP regex already
// covers it — a POST with no session must answer JSON, never 307 to
// /login.
//
// Every write is conditional on (id, storage_path) plus a status guard,
// so duplicate deliveries are idempotent and a straggler can never
// overwrite a newer attempt's progress.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/model-\d+\.zip$/i;

const STATUSES = ["processing", "ready", "failed"] as const;
type CallbackStatus = (typeof STATUSES)[number];

interface Body {
  rowId?: unknown;
  storagePath?: unknown;
  token?: unknown;
  status?: unknown;
  error?: unknown;
  metrics?: unknown;
}

interface ModelRow {
  id: string;
  tree_id: string;
  person_id: string;
  status: string;
  storage_path: string;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ treeId: string }> }
) {
  const { treeId } = await params;
  if (!UUID_RE.test(treeId)) {
    return NextResponse.json({ ok: false, error: "bad_tree" }, { status: 400 });
  }

  const parsed = await readJsonCapped<Body>(req, 16_384);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const rowId =
    typeof body.rowId === "string" && UUID_RE.test(body.rowId) ? body.rowId : null;
  const storagePath =
    typeof body.storagePath === "string" &&
    PATH_RE.test(body.storagePath) &&
    body.storagePath.startsWith(`${treeId}/`)
      ? body.storagePath
      : null;
  const status = STATUSES.includes(body.status as CallbackStatus)
    ? (body.status as CallbackStatus)
    : null;
  if (!rowId || !storagePath || !status) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  // Token before database: an unauthenticated caller learns nothing —
  // not even whether the row exists.
  const token = typeof body.token === "string" ? body.token : "";
  if (!verifyModel3dCallbackToken(rowId, storagePath, token)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const sv = serviceSupabase();
  const { data, error: rowErr } = await sv
    .from("person_models")
    .select("id, tree_id, person_id, status, storage_path")
    .eq("id", rowId)
    .maybeSingle();
  if (rowErr) {
    logger.error({ err: rowErr, rowId }, "model3d callback: row lookup failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const row = data as ModelRow | null;
  if (!row || row.tree_id !== treeId) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  // The nonce check. A superseded attempt's callback is not an error —
  // it's yesterday's mail. Acknowledge it so Modal stops retrying, and
  // touch nothing.
  if (row.storage_path !== storagePath) {
    logger.info({ rowId, storagePath }, "model3d callback: stale attempt ignored");
    return NextResponse.json({ ok: true, stale: true });
  }

  const folder = `${row.tree_id}/${row.person_id}`;

  if (status === "processing") {
    // queued → processing; anything else means this already arrived (or
    // the run finished before the notice did), and either way it's done.
    await sv
      .from("person_models")
      .update({ status: "processing" })
      .eq("id", rowId)
      .eq("storage_path", storagePath)
      .eq("status", "queued");
    return NextResponse.json({ ok: true });
  }

  // ready and failed both need to know what actually landed in storage.
  const { data: listed, error: listErr } = await sv.storage
    .from("person-models")
    .list(folder, { limit: 100 });
  if (listErr) {
    logger.error({ err: listErr, folder }, "model3d callback: folder list failed");
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
  const files = (listed ?? []).map((f) => f.name);
  const modelName = storagePath.slice(folder.length + 1);
  const previewName = modelName.replace(/^model-(\d+)\.zip$/, "preview-$1.png");

  if (status === "ready") {
    // Never flip ready over a hole: if the upload's PUT was lost, a ready
    // row would 404 its way down the face ladder forever.
    if (!files.includes(modelName)) {
      logger.warn({ rowId, storagePath }, "model3d callback: ready but no object");
      await sv
        .from("person_models")
        .update({ status: "failed", error: "upload_missing" })
        .eq("id", rowId)
        .eq("storage_path", storagePath)
        .in("status", ["queued", "processing"]);
      return NextResponse.json({ ok: true });
    }

    const { data: flipped, error: updateErr } = await sv
      .from("person_models")
      .update({
        status: "ready",
        error: null,
        preview_path: files.includes(previewName) ? `${folder}/${previewName}` : null,
      })
      .eq("id", rowId)
      .eq("storage_path", storagePath)
      .in("status", ["queued", "processing"])
      .select("id");
    if (updateErr) {
      logger.error({ err: updateErr, rowId }, "model3d callback: ready flip failed");
      return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
    }
    if (flipped && flipped.length > 0) {
      // The new head is live; every older epoch's bytes are unreachable
      // (the proxy resolves through the row) and now unowned. Cleanup is
      // best-effort — orphaned bytes cost cents, a failed remove must
      // not fail the head.
      const orphans = files
        .filter((name) => name !== modelName && name !== previewName)
        .map((name) => `${folder}/${name}`);
      if (orphans.length > 0) {
        const { error: removeErr } = await sv.storage
          .from("person-models")
          .remove(orphans);
        if (removeErr) {
          logger.warn({ err: removeErr, orphans }, "model3d callback: cleanup failed");
        }
      }
      logger.info(
        { rowId, treeId, storagePath, metrics: body.metrics ?? null },
        "model3d head ready"
      );
    }
    return NextResponse.json({ ok: true });
  }

  // status === "failed"
  const code = coerceModel3dError(body.error);

  // A failed REgenerate should cost nothing: cleanup only runs on
  // success, so the superseded head's bytes are still in the folder —
  // point the row back at the newest of them and the person keeps their
  // face. Only a first-ever generation truly ends up `failed`.
  const oldZips = files
    .filter((name) => /^model-\d+\.zip$/.test(name) && name !== modelName)
    .sort()
    .reverse();
  if (oldZips.length > 0) {
    const restored = oldZips[0];
    const restoredPreview = restored.replace(/^model-(\d+)\.zip$/, "preview-$1.png");
    await sv
      .from("person_models")
      .update({
        status: "ready",
        storage_path: `${folder}/${restored}`,
        preview_path: files.includes(restoredPreview)
          ? `${folder}/${restoredPreview}`
          : null,
        // Kept on the row so the UI can say "regeneration failed, the
        // previous head is still live" instead of pretending it worked.
        error: code,
      })
      .eq("id", rowId)
      .eq("storage_path", storagePath)
      .in("status", ["queued", "processing"]);
    logger.warn(
      { rowId, treeId, code, restored, metrics: body.metrics ?? null },
      "model3d generation failed; previous head restored"
    );
    return NextResponse.json({ ok: true });
  }

  await sv
    .from("person_models")
    .update({ status: "failed", error: code })
    .eq("id", rowId)
    .eq("storage_path", storagePath)
    .in("status", ["queued", "processing"]);
  logger.warn(
    { rowId, treeId, code, metrics: body.metrics ?? null },
    "model3d generation failed"
  );
  return NextResponse.json({ ok: true });
}
