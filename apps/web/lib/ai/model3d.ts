import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// In-app 3D head generation (Weerzien Phase E, generation tier) — the
// pieces the generate route and the callback route must agree on.
//
// The generate route queues a job on Modal and hands it a callback URL.
// That callback arrives with no session, so — exactly like the digest's
// unsubscribe link (lib/digest/unsub-token.ts, the template for this
// file) — the request itself must carry proof it belongs to the job we
// started. HMAC over the row id AND the storage path does that: the path
// carries the epoch the generate route minted, so the token is not just
// "may write this row" but "may finish THIS attempt". A callback from a
// superseded attempt verifies fine and is then answered `stale` by the
// route, because the row has moved on to a different path.

const DIGEST = "sha256";

/** Missing secret is fatal by design — a blank-keyed HMAC is forgeable. */
function secret(): string {
  const s = process.env.MODEL3D_CALLBACK_SECRET;
  if (!s) throw new Error("MODEL3D_CALLBACK_SECRET is not set");
  return s;
}

export function model3dCallbackToken(rowId: string, storagePath: string): string {
  return createHmac(DIGEST, secret())
    .update(`model3d:${rowId}:${storagePath}`)
    .digest("hex");
}

/**
 * Constant-time comparison, with a length check in front of it because
 * timingSafeEqual throws on mismatched lengths rather than returning
 * false — and a thrown exception is itself a timing signal.
 */
export function verifyModel3dCallbackToken(
  rowId: string,
  storagePath: string,
  token: string
): boolean {
  if (typeof token !== "string" || token.length === 0) return false;
  let expected: string;
  try {
    expected = model3dCallbackToken(rowId, storagePath);
  } catch {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The artifact paths for one generation attempt. The epoch in the
 * filename is the attempt's identity (and the callback's nonce); the
 * folder shape satisfies person_models' path CHECKs, which pin every
 * object to the row's own {tree}/{person}/ folder.
 */
export function modelPaths(
  treeId: string,
  personId: string,
  epoch: number
): { model: string; preview: string } {
  return {
    model: `${treeId}/${personId}/model-${epoch}.zip`,
    preview: `${treeId}/${personId}/preview-${epoch}.png`,
  };
}

/**
 * A queued/processing row older than this is a job that died without
 * managing to say so — Modal crashed pre-callback, or every callback
 * attempt was lost. The whole pipeline takes ~5–15 minutes; half an hour
 * is many times that, so past it the row unblocks and Retry works again.
 */
export const STALE_AFTER_MS = 30 * 60_000;

export function isModelStale(status: string, updatedAt: string | null): boolean {
  if (status !== "queued" && status !== "processing") return false;
  if (!updatedAt) return true;
  const t = Date.parse(updatedAt);
  if (Number.isNaN(t)) return true;
  return Date.now() - t > STALE_AFTER_MS;
}

/**
 * Everything the `error` column is allowed to hold. The callback body is
 * written by code running off-platform; whatever it says is coerced onto
 * this list before persisting, so the column never carries free text a
 * UI would have to render blind.
 */
export const MODEL3D_ERRORS = [
  "no_face",
  "quality_gate",
  "pipeline_error",
  "source_download_failed",
  "upload_failed",
  "upload_missing",
  "trigger_failed",
] as const;

export type Model3dError = (typeof MODEL3D_ERRORS)[number];

export function coerceModel3dError(raw: unknown): Model3dError {
  return MODEL3D_ERRORS.includes(raw as Model3dError)
    ? (raw as Model3dError)
    : "pipeline_error";
}
