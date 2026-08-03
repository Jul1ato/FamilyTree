import { timingSafeEqual } from "node:crypto";

/**
 * The shared-secret check on the digest cron route.
 *
 * rejectCrossSite deliberately lets a header-less server-to-server
 * request through (csrf.ts:12-14), which is right for a GitHub Actions
 * curl and means this comparison is the only thing standing between the
 * open internet and a route that can email every member of every tree.
 *
 * Extracted from the route so it can actually be tested — a Next route
 * file exports handlers and nothing else.
 */
export function cronSecretOk(header: string | null, expected: string): boolean {
  const raw = (header ?? "").trim();
  // HTTP auth schemes are case-insensitive (RFC 7235 §2.1), and a secret
  // pasted into a secrets UI with a stray newline is a real thing.
  const presented = /^bearer\s/i.test(raw) ? raw.replace(/^bearer\s+/i, "") : raw;
  if (!presented || !expected.trim()) return false;
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  // Length is compared first because timingSafeEqual throws on unequal
  // buffers rather than returning false, and a thrown exception is
  // itself a timing signal.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
