import { createHmac, timingSafeEqual } from "node:crypto";

// One-click unsubscribe without a session.
//
// A mail client follows the footer link with no cookies and no
// opportunity to log in, so the link itself has to carry proof of who it
// belongs to. HMAC over the user id with a server-side secret does that:
// unguessable without the secret, verifiable without a database round
// trip, and — because it isn't a session — useless for anything except
// turning this one flag on.
//
// No expiry on purpose. An unsubscribe link that has gone stale is an
// unsubscribe that doesn't happen, and "stop emailing me" must work from
// a message someone finds six months later.

const DIGEST = "sha256";

/** Missing secret is fatal by design — a blank-keyed HMAC is forgeable. */
function secret(): string {
  const s = process.env.DIGEST_UNSUB_SECRET;
  if (!s) throw new Error("DIGEST_UNSUB_SECRET is not set");
  return s;
}

export function unsubToken(userId: string): string {
  return createHmac(DIGEST, secret()).update(userId).digest("hex");
}

/**
 * Constant-time comparison, with a length check in front of it because
 * timingSafeEqual throws on mismatched lengths rather than returning
 * false — and a thrown exception is itself a timing signal.
 */
export function verifyUnsubToken(userId: string, token: string): boolean {
  if (typeof token !== "string" || token.length === 0) return false;
  let expected: string;
  try {
    expected = unsubToken(userId);
  } catch {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** The footer link, ready to paste into an email. */
export function unsubUrl(origin: string, userId: string): string {
  const params = new URLSearchParams({ u: userId, t: unsubToken(userId) });
  return `${origin}/api/digest/unsubscribe?${params.toString()}`;
}
