import "server-only";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// Password gate for a view-link. A link's password is optional per-share
// state (branch_shares.password_hash), not a new identity system — every
// visitor who knows the password is the same anonymous "unlocked"
// visitor, same as Notion's or WeTransfer's "protect with a password".
//
// Storage: scrypt (Node's built-in, no new dependency) with a random
// 16-byte salt, stored as `saltHex:hashHex`. Never the plaintext.
//
// "Remembering" an unlock: rather than a server-side session table, the
// unlock cookie's value is HMAC_SHA256(key=password_hash, data=code) —
// only derivable by someone who has already proven they know the
// password. This needs no new server secret, and revoking/reminting a
// password changes password_hash, which silently invalidates every
// cookie issued under the old one.

const SALT_BYTES = 16;
const KEY_LEN = 64;

export function hashSharePassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, KEY_LEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

/** Malformed `stored` (hand-edited row, truncation) fails closed, never throws. */
export function verifySharePassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [saltHex, hashHex] = parts;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltHex, "hex");
    expected = Buffer.from(hashHex, "hex");
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;
  let actual: Buffer;
  try {
    actual = scryptSync(password, salt, expected.length);
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** Cookie name is per-code so unlocking one share never leaks into another. */
export function shareUnlockCookieName(code: string): string {
  return `swp_${code.slice(0, 16)}`;
}

export function shareUnlockCookieValue(passwordHash: string, code: string): string {
  return createHmac("sha256", passwordHash).update(code).digest("hex");
}

/**
 * True when the visitor may proceed: no password set, or their cookie
 * proves they already unlocked this exact code under the current hash.
 * Length-checked before `timingSafeEqual` because it throws (rather than
 * returning false) on mismatched lengths, and a thrown exception is
 * itself a timing signal.
 */
export function sharePasswordOk(
  passwordHash: string | null,
  code: string,
  cookieValue: string | undefined
): boolean {
  if (!passwordHash) return true;
  if (!cookieValue) return false;
  const expected = Buffer.from(shareUnlockCookieValue(passwordHash, code), "utf8");
  const actual = Buffer.from(cookieValue, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
