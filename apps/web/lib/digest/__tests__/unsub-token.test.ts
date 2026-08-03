import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { unsubToken, unsubUrl, verifyUnsubToken } from "../unsub-token";

const USER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

let saved: string | undefined;

beforeEach(() => {
  saved = process.env.DIGEST_UNSUB_SECRET;
  process.env.DIGEST_UNSUB_SECRET = "test-secret-not-a-real-one";
});

afterEach(() => {
  if (saved === undefined) delete process.env.DIGEST_UNSUB_SECRET;
  else process.env.DIGEST_UNSUB_SECRET = saved;
});

describe("unsubToken", () => {
  test("round-trips", () => {
    expect(verifyUnsubToken(USER, unsubToken(USER))).toBe(true);
  });

  test("is stable across calls — links in old mail must keep working", () => {
    expect(unsubToken(USER)).toBe(unsubToken(USER));
  });

  test("one member's token doesn't unsubscribe another", () => {
    expect(verifyUnsubToken(OTHER, unsubToken(USER))).toBe(false);
  });

  test("a flipped character is rejected", () => {
    const token = unsubToken(USER);
    const tampered = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
    expect(verifyUnsubToken(USER, tampered)).toBe(false);
  });

  test("truncation is rejected — length is checked before the compare", () => {
    expect(verifyUnsubToken(USER, unsubToken(USER).slice(0, 16))).toBe(false);
  });

  test("empty and non-string tokens are rejected without throwing", () => {
    expect(verifyUnsubToken(USER, "")).toBe(false);
    expect(verifyUnsubToken(USER, undefined as unknown as string)).toBe(false);
    expect(verifyUnsubToken(USER, null as unknown as string)).toBe(false);
  });

  test("a different secret invalidates every token", () => {
    const token = unsubToken(USER);
    process.env.DIGEST_UNSUB_SECRET = "a-different-secret";
    expect(verifyUnsubToken(USER, token)).toBe(false);
  });

  // A blank-keyed HMAC is forgeable by anyone who reads the source, so
  // the missing-secret case must fail rather than quietly sign.
  test("no secret means no token, and no verification either", () => {
    delete process.env.DIGEST_UNSUB_SECRET;
    expect(() => unsubToken(USER)).toThrow();
    expect(verifyUnsubToken(USER, "anything")).toBe(false);
  });
});

describe("unsubUrl", () => {
  test("carries both halves the route needs", () => {
    const url = new URL(unsubUrl("https://app.stamboom.xyz", USER));
    expect(url.pathname).toBe("/api/digest/unsubscribe");
    expect(url.searchParams.get("u")).toBe(USER);
    expect(verifyUnsubToken(USER, url.searchParams.get("t") ?? "")).toBe(true);
  });

  test("has no query-string escaping surprises", () => {
    const url = unsubUrl("https://app.stamboom.xyz", USER);
    expect(url).not.toContain(" ");
    expect(url.startsWith("https://app.stamboom.xyz/api/digest/unsubscribe?")).toBe(
      true
    );
  });
});
