import { describe, it, expect } from "vitest";
import { getClientIp } from "@/lib/request-ip";

function h(headers: Record<string, string>): Headers {
  return new Headers(headers);
}

describe("getClientIp", () => {
  it("prefers x-real-ip", () => {
    expect(
      getClientIp(h({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4" }))
    ).toBe("203.0.113.7");
  });

  it("takes the RIGHTMOST x-forwarded-for hop (the one Vercel appended)", () => {
    // The leftmost entries are attacker-controlled: a client can send
    // "X-Forwarded-For: 9.9.9.9" and have it prepended. Only the last hop
    // is written by the trusted proxy.
    expect(getClientIp(h({ "x-forwarded-for": "9.9.9.9, 10.0.0.1, 203.0.113.7" }))).toBe(
      "203.0.113.7"
    );
  });

  it("does not let a spoofed leftmost value through", () => {
    const spoofed = getClientIp(h({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" }));
    expect(spoofed).not.toBe("1.1.1.1");
  });

  it("handles a single-hop x-forwarded-for", () => {
    expect(getClientIp(h({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
  });

  it("returns null when no IP headers are present", () => {
    expect(getClientIp(h({}))).toBeNull();
  });

  it("ignores empty hops", () => {
    expect(getClientIp(h({ "x-forwarded-for": "1.2.3.4, , " }))).toBe("1.2.3.4");
  });
});
