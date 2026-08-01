import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * The limiter is imported at the top of API routes, so anything it throws
 * during module init happens inside `next build`'s page-data collection
 * and fails the deployment.
 *
 * That is not hypothetical: Vercel stores env vars marked "sensitive" so
 * they cannot be read back, and this project's CI does a prebuilt deploy
 * (`vercel pull` + `vercel build`). The pull handed the build the literal
 * string "[SENSITIVE]" as UPSTASH_REDIS_REST_URL, @upstash/redis threw a
 * UrlError, and production stopped deploying.
 *
 * A rate limiter is a safety net; a broken one must degrade to "disabled",
 * never take the app down.
 */

const ORIGINAL = { ...process.env };

async function freshImport() {
  vi.resetModules();
  return import("@/lib/ratelimit");
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.restoreAllMocks();
});

describe("ratelimit module init never throws", () => {
  it("survives the exact Vercel [SENSITIVE] value that broke the deploy", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "[SENSITIVE]";
    process.env.UPSTASH_REDIS_REST_TOKEN = "[SENSITIVE]";
    const mod = await freshImport();
    await expect(mod.loginRateLimit.limit("probe")).resolves.toEqual({
      success: true,
    });
  });

  it("survives missing credentials", async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const mod = await freshImport();
    await expect(mod.loginRateLimit.limit("probe")).resolves.toEqual({
      success: true,
    });
  });

  it("survives a non-https URL", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "redis://localhost:6379";
    process.env.UPSTASH_REDIS_REST_TOKEN = "tok";
    const mod = await freshImport();
    await expect(mod.loginRateLimit.limit("probe")).resolves.toEqual({
      success: true,
    });
  });

  it("survives a URL present but token missing", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const mod = await freshImport();
    await expect(mod.loginRateLimit.limit("probe")).resolves.toEqual({
      success: true,
    });
  });

  it("warns loudly when disabled, so it is visible in build logs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.UPSTASH_REDIS_REST_URL = "[SENSITIVE]";
    process.env.UPSTASH_REDIS_REST_TOKEN = "[SENSITIVE]";
    await freshImport();
    expect(warn).toHaveBeenCalled();
    const msg = warn.mock.calls.flat().join(" ");
    expect(msg).toMatch(/rate limiting is disabled/i);
  });

  it("every exported limiter is callable and fails open when disabled", async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const mod = await freshImport();
    const limiters = [
      "loginRateLimit",
      "forgotPasswordRateLimit",
      "inviteRateLimit",
      "importRateLimit",
      "accessRequestRateLimit",
    ] as const;
    for (const name of limiters) {
      const l = (mod as unknown as Record<
        string,
        { limit: (k: string) => Promise<{ success: boolean }> }
      >)[name];
      expect(l, `${name} should be exported`).toBeDefined();
      await expect(l.limit("probe"), `${name} should fail open`).resolves.toEqual({
        success: true,
      });
    }
  });
});
