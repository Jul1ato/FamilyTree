import "server-only";
import { getRedis } from "@/lib/ratelimit";
import logger from "@/lib/logger";
import type { ArchiveScan, ExtractedRecord } from "./extraction";

// Public archive documents are cached independently of private tree matches.
// resolve-hydration.ts owns typed retries and request coalescing; the route
// schedules successful writes with Next's after() so they outlive the response.

/** A hung Redis must not add to the latency this cache exists to cut. */
const REDIS_READ_TIMEOUT_MS = 300;
const REDIS_WRITE_TIMEOUT_MS = 3_000;

/** Archive records don't change. The ceiling is about keeping the
 *  keyspace bounded, not about freshness. */
const TTL_SECONDS = 30 * 24 * 60 * 60;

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
      REDIS_READ_TIMEOUT_MS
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
      REDIS_WRITE_TIMEOUT_MS
    );
  } catch (err) {
    logger.warn({ err, externalId }, "hydrate-cache: write failed");
  }
}
