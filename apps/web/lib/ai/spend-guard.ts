import "server-only";
import { getRedis } from "@/lib/ratelimit";
import logger from "@/lib/logger";

// The counters that stand between a family and someone else's invoice.
//
// Everything in lib/ratelimit.ts fails OPEN: a limiter is a safety net,
// and a Redis outage must not take the app down. That is the right call
// for the features it guards, where the worst case is a larger-than-usual
// Anthropic bill on an account we already meter three other ways.
//
// It is the wrong call here. ElevenLabs charges per character, D-ID
// charges per streaming minute, Replicate charges per prediction — and a
// fail-open guard in front of a per-minute meter is not a guard, it is a
// hope. So every helper on this page fails CLOSED: if Redis cannot be
// reached, the answer is "no", the route answers 503, and the UI drops to
// the free layer of the same feature. A visitor who briefly gets the
// browser's own voice instead of the premium one has lost almost nothing;
// an unbounded D-ID session has lost real money.
//
// The free layers never touch this file. Persona chat, the living
// portrait and browser speech all keep the fail-open limiters, because
// their degraded state is "the feature is off", which is worse than the
// exposure.

/** A hung Redis must not eat the route's whole 60s budget. */
const PROBE_TIMEOUT_MS = 3_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`spend-guard: redis timed out after ${ms}ms`)),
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

/**
 * Is the spend bookkeeping actually working right now?
 *
 * Call this FIRST in any route that is about to spend money at an outside
 * provider, before the provider call and before any signed URL is minted.
 *
 * @returns false when Redis is unconfigured, unreachable or slow — in
 * which case the caller must answer 503 rather than proceed.
 */
export async function spendGuardAvailable(): Promise<boolean> {
  const redis = getRedis();
  if (!redis) {
    logger.warn("spend-guard: Redis is not configured; refusing external spend");
    return false;
  }
  try {
    await withTimeout(redis.ping(), PROBE_TIMEOUT_MS);
    return true;
  } catch (err) {
    logger.warn({ err }, "spend-guard: Redis unreachable; refusing external spend");
    return false;
  }
}

// ── Budgets ──────────────────────────────────────────────────────────

/**
 * Spend `units` against a 24-hour budget held under `key`.
 *
 * A plain INCRBY, not a sliding window: this is an accountant's counter,
 * and the honest failure mode of a fixed daily bucket (a family that
 * starts at 23:55 gets two budgets) is one we can live with, where a
 * fail-open sliding window's honest failure mode is an unbounded bill.
 *
 * Two properties this has to get exactly right, and both were wrong when
 * the EXPIRE was simply issued after every INCRBY:
 *
 *  1. THE DAY MUST ACTUALLY END. Re-issuing the TTL on every call slides
 *     the window forward, so a tree that reaches its ceiling and keeps
 *     trying pushes the reset another 24 hours out with each attempt —
 *     the budget stops being daily and becomes permanent. The TTL is set
 *     when this call created the key, and otherwise only repaired if it
 *     is missing (a crash between the two commands would otherwise leave
 *     an immortal key, which is the same bug from the other direction).
 *  2. A REFUSAL MUST COST NOTHING. The increment happens before the
 *     ceiling is known, so a rejected request has to hand its units back
 *     — otherwise failed attempts accumulate against a counter that is
 *     already over, and the tree can never come back under it.
 *
 * @returns false when the budget is spent, or when Redis failed.
 */
export async function spendDailyBudget(
  key: string,
  units: number,
  ceiling: number
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  let total: number;
  try {
    total = await withTimeout(redis.incrby(key, units), PROBE_TIMEOUT_MS);
  } catch (err) {
    // The increment itself failed, so nothing was charged and there is
    // nothing to give back. Refuse, and let the caller degrade.
    logger.warn({ err, key }, "spend-guard: budget write failed; refusing spend");
    return false;
  }

  // TTL housekeeping is bookkeeping, not the spend decision, and gets its
  // own try/catch for exactly that reason: sharing one with the INCRBY
  // meant a three-second Redis blip on the TTL call jumped past the
  // refund below, so units already charged were kept AND the caller was
  // told the budget was spent. A handful of those and a tree has lost its
  // whole day to a network hiccup.
  try {
    if (total <= units) {
      // This call created the key: start the day.
      await withTimeout(redis.expire(key, 86_400), PROBE_TIMEOUT_MS);
    } else {
      // -1 (no expiry) or -2 (gone) both mean the day never started.
      const ttl = await withTimeout(redis.ttl(key), PROBE_TIMEOUT_MS);
      if (ttl < 0) await withTimeout(redis.expire(key, 86_400), PROBE_TIMEOUT_MS);
    }
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: budget TTL housekeeping failed");
  }

  if (total > ceiling) {
    await refundDailyBudget(key, units);
    return false;
  }
  return true;
}

/**
 * Give back units that were reserved but never spent — a provider call
 * that failed before it cost anything. Best-effort by design: a refund
 * that goes missing costs the family a little headroom, and a refund
 * that fails loudly costs them the error message they actually needed.
 */
export async function refundDailyBudget(key: string, units: number): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(redis.incrby(key, -units), PROBE_TIMEOUT_MS);
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: refund failed (harmless)");
  }
}

// ── Single-flight locks ──────────────────────────────────────────────

/**
 * SET NX with a TTL: one holder at a time, and the lock evaporates on its
 * own if the holder dies. Used to stop one account opening five D-ID
 * streams at once from five tabs.
 *
 * The TTL is the real safety property, not the release call — a browser
 * tab that is closed mid-stream never calls anything.
 */
export async function acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  try {
    const res = await withTimeout(
      redis.set(key, "1", { nx: true, ex: ttlSeconds }),
      PROBE_TIMEOUT_MS
    );
    return res === "OK";
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: lock write failed; refusing spend");
    return false;
  }
}

export async function releaseLock(key: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(redis.del(key), PROBE_TIMEOUT_MS);
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: lock release failed (TTL will clear it)");
  }
}

// ── Short-lived server-side state ────────────────────────────────────
//
// Stream bindings and in-flight prediction ids. Deliberately NO in-memory
// Map fallback: Vercel runs several instances and they share no memory, so
// a fallback would bind a stream on one instance and 403 the next request
// on another. Redis or nothing.

export async function rememberJson<T>(
  key: string,
  value: T,
  ttlSeconds: number
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  try {
    await withTimeout(
      redis.set(key, JSON.stringify(value), { ex: ttlSeconds }),
      PROBE_TIMEOUT_MS
    );
    return true;
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: state write failed");
    return false;
  }
}

export async function recallJson<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    const raw = await withTimeout(redis.get<unknown>(key), PROBE_TIMEOUT_MS);
    if (raw == null) return null;
    // The Upstash REST client parses JSON responses for you when it can,
    // so a value written as JSON comes back as an object, not a string.
    // Handle both rather than betting on which.
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    }
    return raw as T;
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: state read failed");
    return null;
  }
}

export async function forget(key: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(redis.del(key), PROBE_TIMEOUT_MS);
  } catch (err) {
    logger.warn({ err, key }, "spend-guard: state delete failed (TTL will clear it)");
  }
}
