import { describe, test, expect, beforeEach, afterEach } from "vitest";
import {
  parseUnsubKind,
  unsubToken,
  unsubUrl,
  verifyUnsubToken,
} from "../unsub-token";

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

// Two weekly mailings, two opt-out columns. The kind is signed, so a
// link for one can never switch off the other — and the digest's own
// links, which predate the whole idea of kinds, still have to verify.
describe("unsubscribe kinds", () => {
  test("the digest's signed material is unchanged — old links keep working", () => {
    // What the pre-kinds implementation produced: HMAC over the bare id.
    expect(unsubToken(USER, "digest")).toBe(unsubToken(USER));
  });

  test("a story token is not a digest token", () => {
    expect(unsubToken(USER, "story")).not.toBe(unsubToken(USER, "digest"));
  });

  test("a story link cannot turn off the digest", () => {
    expect(verifyUnsubToken(USER, unsubToken(USER, "story"), "digest")).toBe(false);
  });

  test("a digest link cannot turn off the stories", () => {
    expect(verifyUnsubToken(USER, unsubToken(USER, "digest"), "story")).toBe(false);
  });

  test("each kind round-trips against itself", () => {
    expect(verifyUnsubToken(USER, unsubToken(USER, "story"), "story")).toBe(true);
    expect(verifyUnsubToken(USER, unsubToken(USER, "digest"), "digest")).toBe(true);
  });

  test("the digest URL carries no k= — byte-identical to the old one", () => {
    const url = new URL(unsubUrl("https://app.stamboom.xyz", USER, "digest"));
    expect(url.searchParams.get("k")).toBe(null);
  });

  test("the story URL names its kind", () => {
    const url = new URL(unsubUrl("https://app.stamboom.xyz", USER, "story"));
    expect(url.searchParams.get("k")).toBe("story");
    expect(
      verifyUnsubToken(USER, url.searchParams.get("t") ?? "", "story")
    ).toBe(true);
  });

  test("an absent or unrecognised k means digest", () => {
    expect(parseUnsubKind(null)).toBe("digest");
    expect(parseUnsubKind("")).toBe("digest");
    expect(parseUnsubKind("newsletter")).toBe("digest");
    expect(parseUnsubKind("story")).toBe("story");
  });
});
