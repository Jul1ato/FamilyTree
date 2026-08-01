import { describe, it, expect } from "vitest";
import { rejectCrossSite, rejectOversizedBody, readJsonCapped } from "@/lib/api/csrf";

function req(headers: Record<string, string>, body?: string): Request {
  return new Request("https://app.stamboom.xyz/api/profile/locale", {
    method: "POST",
    headers: { host: "app.stamboom.xyz", ...headers },
    body,
  });
}

describe("rejectCrossSite", () => {
  it("allows same-origin requests", () => {
    expect(rejectCrossSite(req({ "sec-fetch-site": "same-origin" }))).toBeNull();
  });

  it("allows direct navigation (sec-fetch-site: none)", () => {
    expect(rejectCrossSite(req({ "sec-fetch-site": "none" }))).toBeNull();
  });

  it("allows requests with no CSRF-relevant headers (curl, server-to-server)", () => {
    // No ambient cookies in that case, so the route's own auth check governs.
    expect(rejectCrossSite(req({}))).toBeNull();
  });

  it("rejects cross-site fetches", () => {
    const res = rejectCrossSite(req({ "sec-fetch-site": "cross-site" }));
    expect(res?.status).toBe(403);
  });

  it("rejects same-site-but-different-subdomain fetches", () => {
    const res = rejectCrossSite(req({ "sec-fetch-site": "same-site" }));
    expect(res?.status).toBe(403);
  });

  it("rejects a foreign Origin even without sec-fetch-site", () => {
    const res = rejectCrossSite(req({ origin: "https://evil.example" }));
    expect(res?.status).toBe(403);
  });

  it("accepts a matching Origin", () => {
    expect(
      rejectCrossSite(req({ origin: "https://app.stamboom.xyz" }))
    ).toBeNull();
  });

  it("rejects an unparseable Origin", () => {
    const res = rejectCrossSite(req({ origin: "not-a-url" }));
    expect(res?.status).toBe(403);
  });
});

describe("body size caps", () => {
  it("rejects an oversized declared Content-Length", () => {
    const res = rejectOversizedBody(req({ "content-length": String(200 * 1024) }));
    expect(res?.status).toBe(413);
  });

  it("allows a small declared body", () => {
    expect(rejectOversizedBody(req({ "content-length": "120" }))).toBeNull();
  });

  it("rejects an oversized body even when Content-Length lies", async () => {
    const big = JSON.stringify({ locale: "x".repeat(5000) });
    const result = await readJsonCapped(req({ "content-length": "10" }, big), 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(413);
  });

  it("parses a valid small JSON body", async () => {
    const result = await readJsonCapped<{ locale: string }>(
      req({}, JSON.stringify({ locale: "nl" })),
      1024
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.locale).toBe("nl");
  });

  it("rejects malformed JSON with 400", async () => {
    const result = await readJsonCapped(req({}, "{not json"), 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(400);
  });
});
