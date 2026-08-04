import { describe, it, expect } from "vitest";
import {
  MAX_VERIFIED_FACTORS,
  canEnrollAnotherFactor,
  cleanFriendlyName,
  countVerifiedFactors,
  isLastVerifiedFactor,
  shouldNudgeForBackupFactor,
  uniqueFriendlyName,
} from "@/lib/auth/mfa-policy";

// The rules that decide whether adding a factor is allowed and whether
// removing one silently turns 2FA off. Both server actions and the
// account UI ask these, so they have to agree — and "is this the last
// one" is the answer that stands between a family member and a lockout.

const v = (id: string) => ({ id, status: "verified" as const });
const draft = (id: string) => ({ id, status: "unverified" as const });

describe("countVerifiedFactors", () => {
  it("ignores unverified drafts — they protect nothing", () => {
    expect(countVerifiedFactors([v("a"), draft("b"), draft("c")])).toBe(1);
  });

  it("counts nothing for an empty account", () => {
    expect(countVerifiedFactors([])).toBe(0);
  });
});

describe("canEnrollAnotherFactor", () => {
  it("allows the first factor", () => {
    expect(canEnrollAnotherFactor([])).toBe(true);
  });

  it("allows a backup while under the cap", () => {
    expect(canEnrollAnotherFactor([v("a")])).toBe(true);
  });

  it("refuses once the cap is reached", () => {
    const full = Array.from({ length: MAX_VERIFIED_FACTORS }, (_, i) =>
      v(`f${i}`)
    );
    expect(canEnrollAnotherFactor(full)).toBe(false);
  });

  it("refuses if somehow already over the cap", () => {
    const over = Array.from({ length: MAX_VERIFIED_FACTORS + 3 }, (_, i) =>
      v(`f${i}`)
    );
    expect(canEnrollAnotherFactor(over)).toBe(false);
  });

  it("does not let abandoned drafts eat the budget", () => {
    // A user who bailed out of five key ceremonies must still be able to
    // enrol — the drafts are swept server-side anyway.
    const drafts = Array.from({ length: MAX_VERIFIED_FACTORS }, (_, i) =>
      draft(`d${i}`)
    );
    expect(canEnrollAnotherFactor(drafts)).toBe(true);
  });

  it("leaves real headroom, so 'add a backup' is never refused", () => {
    expect(MAX_VERIFIED_FACTORS).toBeGreaterThanOrEqual(2);
    // Supabase's own ceiling is 10; staying under it keeps enroll calls
    // from failing at the API instead of here.
    expect(MAX_VERIFIED_FACTORS).toBeLessThanOrEqual(10);
  });
});

describe("isLastVerifiedFactor", () => {
  it("is true for the only verified factor", () => {
    expect(isLastVerifiedFactor([v("a")], "a")).toBe(true);
  });

  it("is false when a second verified factor remains", () => {
    expect(isLastVerifiedFactor([v("a"), v("b")], "a")).toBe(false);
  });

  it("ignores drafts when deciding — a draft is not a fallback", () => {
    expect(isLastVerifiedFactor([v("a"), draft("b")], "a")).toBe(true);
  });

  it("is false for a draft being removed while a verified one stands", () => {
    expect(isLastVerifiedFactor([v("a"), draft("b")], "b")).toBe(false);
  });

  it("is false for an id that isn't on the account", () => {
    expect(isLastVerifiedFactor([v("a")], "ghost")).toBe(false);
  });

  it("is false when nothing is enrolled at all", () => {
    expect(isLastVerifiedFactor([], "a")).toBe(false);
    expect(isLastVerifiedFactor([draft("b")], "b")).toBe(false);
  });
});

describe("shouldNudgeForBackupFactor", () => {
  it("nudges exactly at one verified factor", () => {
    expect(shouldNudgeForBackupFactor([v("a")])).toBe(true);
  });

  it("stays quiet with none — that's the enrol prompt's job", () => {
    expect(shouldNudgeForBackupFactor([])).toBe(false);
  });

  it("stays quiet once a backup exists", () => {
    expect(shouldNudgeForBackupFactor([v("a"), v("b")])).toBe(false);
  });

  it("still nudges when the only other method is an abandoned draft", () => {
    expect(shouldNudgeForBackupFactor([v("a"), draft("b")])).toBe(true);
  });
});

describe("cleanFriendlyName", () => {
  it("keeps an ordinary name", () => {
    expect(cleanFriendlyName("YubiKey 5C", "fallback")).toBe("YubiKey 5C");
  });

  it("falls back when nothing usable is left", () => {
    expect(cleanFriendlyName("", "Unnamed key")).toBe("Unnamed key");
    expect(cleanFriendlyName("   ", "Unnamed key")).toBe("Unnamed key");
  });

  // The name is stored verbatim by GoTrue, rendered on the account page
  // and copied into the audit metadata, so control characters must not
  // survive the trip.
  it("strips control characters", () => {
    const raw = `Yubi${String.fromCharCode(13)}Key${String.fromCharCode(10)}${String.fromCharCode(0)}`;
    const cleaned = cleanFriendlyName(raw, "fallback");
    expect(cleaned).toBe("Yubi Key");
    expect(/[\x00-\x1F\x7F]/.test(cleaned)).toBe(false);
  });

  it("collapses whitespace runs and trims", () => {
    expect(cleanFriendlyName("  my    key  ", "fallback")).toBe("my key");
  });

  it("caps the length and never returns trailing space", () => {
    const long = cleanFriendlyName("x".repeat(200), "fallback");
    expect(long.length).toBe(60);
    const spacey = cleanFriendlyName(`${"y".repeat(59)} tail`, "fallback");
    expect(spacey.endsWith(" ")).toBe(false);
  });

  it("keeps ordinary unicode", () => {
    expect(cleanFriendlyName("sleutel — juliaan", "fallback")).toBe(
      "sleutel — juliaan"
    );
  });
});

describe("uniqueFriendlyName", () => {
  // GoTrue rejects a duplicate friendly name outright, so without this a
  // second key called "YubiKey" simply fails to enrol.
  it("returns the base when it is free", () => {
    expect(uniqueFriendlyName("YubiKey", [])).toBe("YubiKey");
    expect(uniqueFriendlyName("YubiKey", ["Phone"])).toBe("YubiKey");
  });

  it("suffixes on collision", () => {
    expect(uniqueFriendlyName("YubiKey", ["YubiKey"])).toBe("YubiKey (2)");
    expect(uniqueFriendlyName("YubiKey", ["YubiKey", "YubiKey (2)"])).toBe(
      "YubiKey (3)"
    );
  });

  it("skips gaps rather than reusing a taken suffix", () => {
    expect(
      uniqueFriendlyName("YubiKey", ["YubiKey", "YubiKey (3)"])
    ).toBe("YubiKey (2)");
  });

  it("ignores nulls in the taken list", () => {
    expect(uniqueFriendlyName("YubiKey", [null, null])).toBe("YubiKey");
  });

  it("terminates even against an absurd number of collisions", () => {
    const taken = ["Key", ...Array.from({ length: 120 }, (_, i) => `Key (${i + 2})`)];
    const name = uniqueFriendlyName("Key", taken);
    expect(taken).not.toContain(name);
  });
});
