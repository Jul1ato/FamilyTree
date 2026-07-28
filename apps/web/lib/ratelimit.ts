import "server-only";

// Simple in-memory rate limiter. Resets per serverless instance (not
// shared across Vercel function replicas), but sufficient to block
// brute-force attempts within a single instance's lifetime.

interface Window {
  count: number;
  resetAt: number;
}

const store = new Map<string, Window>();

function check(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || now > entry.resetAt) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count++;
  return true;
}

export const loginRateLimit = {
  // Sign-in brute-force guard
  limit: (ip: string) => ({ success: check(`login:${ip}`, 10, 60_000) }),
};

/** Forgot / reset email — looser than sign-in; Supabase still enforces its own per-user cooldown. */
export const forgotPasswordRateLimit = {
  limit: (ip: string) => ({ success: check(`forgot:${ip}`, 15, 5 * 60_000) }),
};

export const inviteRateLimit = {
  limit: (userId: string) => ({ success: check(`invite:${userId}`, 10, 3_600_000) }),
};

export const importRateLimit = {
  limit: (userId: string) => ({ success: check(`import:${userId}`, 3, 3_600_000) }),
};

export const accessRequestRateLimit = {
  limit: (userId: string) => ({ success: check(`access-req:${userId}`, 3, 3_600_000) }),
};
