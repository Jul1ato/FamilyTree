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
//
// ─── Kinds ───
//
// There are two weekly emails now (the change digest and the AI story),
// each with its own opt-out column, and a link from one must not switch
// off the other. The kind is therefore inside the signed material, not
// only in the query string — otherwise flipping `k=story` to `k=digest`
// on a link from your own inbox would unsubscribe you from a mail you
// never asked to stop.
//
// The digest's signed input is deliberately still the bare user id. Every
// digest link already sitting in someone's inbox was signed that way, and
// those have to keep working forever — see the "no expiry" paragraph
// above. Only the new kinds carry a prefix.

const DIGEST = "sha256";

export type UnsubKind = "digest" | "story";

/** Missing secret is fatal by design — a blank-keyed HMAC is forgeable. */
function secret(): string {
  const s = process.env.DIGEST_UNSUB_SECRET;
  if (!s) throw new Error("DIGEST_UNSUB_SECRET is not set");
  return s;
}

/** What gets signed. `digest` stays bare for backwards compatibility. */
function material(userId: string, kind: UnsubKind): string {
  return kind === "digest" ? userId : `${kind}:${userId}`;
}

export function unsubToken(userId: string, kind: UnsubKind = "digest"): string {
  return createHmac(DIGEST, secret()).update(material(userId, kind)).digest("hex");
}

/**
 * Constant-time comparison, with a length check in front of it because
 * timingSafeEqual throws on mismatched lengths rather than returning
 * false — and a thrown exception is itself a timing signal.
 */
export function verifyUnsubToken(
  userId: string,
  token: string,
  kind: UnsubKind = "digest"
): boolean {
  if (typeof token !== "string" || token.length === 0) return false;
  let expected: string;
  try {
    expected = unsubToken(userId, kind);
  } catch {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The footer link, ready to paste into an email.
 *
 * `k` is omitted for the digest so its URLs are byte-identical to the
 * ones already in circulation, and the route defaults to "digest" when
 * the parameter is absent.
 */
export function unsubUrl(
  origin: string,
  userId: string,
  kind: UnsubKind = "digest"
): string {
  const params = new URLSearchParams({ u: userId, t: unsubToken(userId, kind) });
  if (kind !== "digest") params.set("k", kind);
  return `${origin}/api/digest/unsubscribe?${params.toString()}`;
}

/** Reads the `k` query parameter; anything unrecognised means digest. */
export function parseUnsubKind(raw: string | null): UnsubKind {
  return raw === "story" ? "story" : "digest";
}
