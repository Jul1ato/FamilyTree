import "server-only";
import { getRedis } from "@/lib/ratelimit";
import logger from "@/lib/logger";
import type { ArchiveScan, ExtractedRecord } from "./extraction";

// Caching the one external call that stands between "Review" and a
// review panel.
//
// Resolving a find calls openarch.nl's show.json for the full A2A
// document. That call is the slowest and by far the least reliable leg
// of the resolve route: a 6s timeout, no key, and a published limit of
// 4 requests/second per IP that a family clicking through an inbox can
// reach on its own. fetchJson swallows every failure into `null`, which
// the route can only report as "Could not open that record just now" —
// so a single blip used to be a dead end that cost the whole route
// again on retry.
//
// Two cheap defences, in order:
//
//   * A retry. One repeat, after a pause longer than their rate window,
//     turns most transient failures into a slightly slower success the
//     reviewer never sees as a failure at all.
//   * A cache. An archive record is immutable in every way we use it —
//     the document was written in 1894 and the index entry for it does
//     not change — so the second open of the same find, by anyone in
//     the family, should not touch openarch at all.
//
// Everything here fails OPEN, the same posture lib/ratelimit.ts takes:
// a cache miss and a broken Redis must be indistinguishable to the
// caller. This is a latency aid, never a source of truth, and it holds
// nothing private — an openarch record is a public index entry, keyed
// by the id the archive itself publishes.

/** A hung Redis must not add to the latency this cache exists to cut. */
const REDIS_TIMEOUT_MS = 3_000;

/** Archive records don't change. The ceiling is about keeping the
 *  keyspace bounded, not about freshness. */
const TTL_SECONDS = 30 * 24 * 60 * 60;

/** Longer than openarch's own 4-requests-per-second window, so a retry
 *  answers a rate-limited first attempt rather than repeating it. */
const RETRY_DELAY_MS = 700;

export interface HydratedRecord {
  record: ExtractedRecord;
  archiveScan: ArchiveScan | null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`hydrate-cache: redis timed out after ${ms}ms`)),
      ms
    );
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function keyFor(externalId: string): string {
  return `hydrate:openarch:${externalId.toLowerCase()}`;
}

/** @returns null on a miss AND on any Redis trouble — the caller makes
 *  the provider call either way. */
export async function recallHydrated(
  externalId: string
): Promise<HydratedRecord | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    const raw = await withTimeout(
      redis.get<unknown>(keyFor(externalId)),
      REDIS_TIMEOUT_MS
    );
    if (raw == null) return null;
    // The Upstash REST client parses JSON for you when it can, so a
    // value written as JSON comes back as an object rather than a
    // string. Handle both rather than betting on which.
    const value =
      typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
    if (typeof value !== "object" || value === null) return null;
    const hydrated = value as HydratedRecord;
    // A cached shape that lost its record is a miss, not a crash later
    // in extractionToPlan.
    if (!hydrated.record || typeof hydrated.record !== "object") return null;
    return hydrated;
  } catch (err) {
    logger.warn({ err, externalId }, "hydrate-cache: read failed");
    return null;
  }
}

export async function rememberHydrated(
  externalId: string,
  value: HydratedRecord
): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(
      redis.set(keyFor(externalId), JSON.stringify(value), { ex: TTL_SECONDS }),
      REDIS_TIMEOUT_MS
    );
  } catch (err) {
    logger.warn({ err, externalId }, "hydrate-cache: write failed");
  }
}

/**
 * One hydrate, and one repeat if it came back empty.
 *
 * `null` from a provider is deliberately ambiguous (openarch-client.ts
 * folds timeout, non-2xx and an unmappable body into the same value),
 * so this cannot tell a rate-limited call apart from a permanently bad
 * record id and retries both. That costs a wasted second on the rare
 * malformed id; the alternative is reaching into provider internals to
 * classify a failure the provider itself declines to classify.
 *
 * @param sleep injectable purely so the tests don't wait 700ms.
 */
export async function hydrateWithRetry(
  hydrate: () => Promise<HydratedRecord | null>,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms))
): Promise<HydratedRecord | null> {
  const first = await hydrate();
  if (first) return first;
  await sleep(RETRY_DELAY_MS);
  return hydrate();
}
