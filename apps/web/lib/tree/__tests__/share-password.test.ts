import { test, expect } from "vitest";
import {
  hashSharePassword,
  verifySharePassword,
  shareUnlockCookieName,
  shareUnlockCookieValue,
  sharePasswordOk,
} from "../share-password";

const CODE = "c".repeat(64);

test("a password verifies against its own hash", () => {
  const hash = hashSharePassword("correct horse battery staple");
  expect(verifySharePassword("correct horse battery staple", hash)).toBe(true);
});

test("the wrong password fails", () => {
  const hash = hashSharePassword("correct horse battery staple");
  expect(verifySharePassword("wrong password", hash)).toBe(false);
});

test("hashing the same password twice never produces the same stored value", () => {
  // A random salt per hash — otherwise two links with the same password
  // would be linkable by a database read alone.
  const a = hashSharePassword("hunter2");
  const b = hashSharePassword("hunter2");
  expect(a).not.toBe(b);
  expect(verifySharePassword("hunter2", a)).toBe(true);
  expect(verifySharePassword("hunter2", b)).toBe(true);
});

test("the stored value never contains the plaintext password", () => {
  const hash = hashSharePassword("hunter2");
  expect(hash).not.toContain("hunter2");
});

test("a malformed stored value fails closed rather than throwing", () => {
  for (const bad of ["", "no-colon-here", "toomany:colons:here", "zz:zz", ":", "abcd:"]) {
    expect(() => verifySharePassword("anything", bad)).not.toThrow();
    expect(verifySharePassword("anything", bad), bad).toBe(false);
  }
});

test("shareUnlockCookieName is namespaced per code, truncated to 16 hex characters", () => {
  const name = shareUnlockCookieName(CODE);
  expect(name).toBe(`swp_${CODE.slice(0, 16)}`);
});

test("shareUnlockCookieValue is deterministic for the same (hash, code)", () => {
  const hash = hashSharePassword("hunter2");
  expect(shareUnlockCookieValue(hash, CODE)).toBe(shareUnlockCookieValue(hash, CODE));
});

test("shareUnlockCookieValue differs across codes for the same hash", () => {
  const hash = hashSharePassword("hunter2");
  const otherCode = "d".repeat(64);
  expect(shareUnlockCookieValue(hash, CODE)).not.toBe(shareUnlockCookieValue(hash, otherCode));
});

test("sharePasswordOk passes with no password set, regardless of cookie", () => {
  expect(sharePasswordOk(null, CODE, undefined)).toBe(true);
  expect(sharePasswordOk(null, CODE, "anything")).toBe(true);
});

test("sharePasswordOk fails a password-protected share with no cookie", () => {
  const hash = hashSharePassword("hunter2");
  expect(sharePasswordOk(hash, CODE, undefined)).toBe(false);
});

test("sharePasswordOk passes a password-protected share with the right cookie", () => {
  const hash = hashSharePassword("hunter2");
  const cookie = shareUnlockCookieValue(hash, CODE);
  expect(sharePasswordOk(hash, CODE, cookie)).toBe(true);
});

test("sharePasswordOk fails a forged or stale cookie", () => {
  const hash = hashSharePassword("hunter2");
  expect(sharePasswordOk(hash, CODE, "not-the-right-value")).toBe(false);
});

test("revoking and re-minting a password (a new hash) invalidates every cookie issued under the old one", () => {
  const oldHash = hashSharePassword("hunter2");
  const cookieFromOldHash = shareUnlockCookieValue(oldHash, CODE);
  const newHash = hashSharePassword("a different password");
  expect(sharePasswordOk(newHash, CODE, cookieFromOldHash)).toBe(false);
});
