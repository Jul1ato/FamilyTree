import { describe, test, expect, vi, beforeEach } from "vitest";

const { getRedisMock } = vi.hoisted(() => ({ getRedisMock: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ getRedis: getRedisMock }));
vi.mock("@/lib/logger", () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import {
  recallHydrated,
  rememberHydrated,
  type HydratedRecord,
} from "../hydrate-cache";

// The whole point of this module is that it is invisible when it fails:
// a broken Redis and a cache miss must be indistinguishable to the
// resolve route, which then just calls the provider as it always did.

const hydrated = {
  record: { recordType: "birth", placeText: "Stompwijk" },
  archiveScan: null,
} as unknown as HydratedRecord;


beforeEach(() => {
  getRedisMock.mockReset();
});

describe("recallHydrated", () => {
  test("returns the record on a hit", async () => {
    const get = vi.fn().mockResolvedValue(hydrated);
    getRedisMock.mockReturnValue({ get });

    await expect(recallHydrated("frl:abc")).resolves.toEqual(hydrated);
    expect(get).toHaveBeenCalledWith("hydrate:openarch:frl:abc");
  });

  test("parses a value that came back as a JSON string", async () => {
    getRedisMock.mockReturnValue({
      get: vi.fn().mockResolvedValue(JSON.stringify(hydrated)),
    });
    await expect(recallHydrated("frl:abc")).resolves.toEqual(hydrated);
  });

  test("a miss is null", async () => {
    getRedisMock.mockReturnValue({ get: vi.fn().mockResolvedValue(null) });
    await expect(recallHydrated("frl:abc")).resolves.toBeNull();
  });

  test("unconfigured Redis is a miss, not a throw", async () => {
    getRedisMock.mockReturnValue(null);
    await expect(recallHydrated("frl:abc")).resolves.toBeNull();
  });

  test("a Redis error is a miss, not a throw", async () => {
    getRedisMock.mockReturnValue({
      get: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    });
    await expect(recallHydrated("frl:abc")).resolves.toBeNull();
  });

  // Better a provider call than a crash deep inside extractionToPlan.
  test("a cached shape with no record is treated as a miss", async () => {
    getRedisMock.mockReturnValue({
      get: vi.fn().mockResolvedValue({ archiveScan: null }),
    });
    await expect(recallHydrated("frl:abc")).resolves.toBeNull();
  });

  test("the key is case-insensitive on the external id", async () => {
    const get = vi.fn().mockResolvedValue(null);
    getRedisMock.mockReturnValue({ get });
    await recallHydrated("FRL:ABC");
    expect(get).toHaveBeenCalledWith("hydrate:openarch:frl:abc");
  });
});

describe("rememberHydrated", () => {
  test("writes with a 30-day TTL", async () => {
    const set = vi.fn().mockResolvedValue("OK");
    getRedisMock.mockReturnValue({ set });

    await rememberHydrated("frl:abc", hydrated);

    expect(set).toHaveBeenCalledWith(
      "hydrate:openarch:frl:abc",
      JSON.stringify(hydrated),
      { ex: 30 * 24 * 60 * 60 }
    );
  });

  test("a write failure is swallowed", async () => {
    getRedisMock.mockReturnValue({
      set: vi.fn().mockRejectedValue(new Error("nope")),
    });
    await expect(rememberHydrated("frl:abc", hydrated)).resolves.toBeUndefined();
  });

  test("unconfigured Redis is a no-op", async () => {
    getRedisMock.mockReturnValue(null);
    await expect(rememberHydrated("frl:abc", hydrated)).resolves.toBeUndefined();
  });
});

test("a hanging cache read stops delaying review after 300 ms", async () => {
  vi.useFakeTimers();
  try {
    getRedisMock.mockReturnValue({ get: vi.fn(() => new Promise(() => {})) });
    const request = recallHydrated("frl:slow");
    await vi.advanceTimersByTimeAsync(300);
    await expect(request).resolves.toBeNull();
  } finally { vi.useRealTimers(); }
});
