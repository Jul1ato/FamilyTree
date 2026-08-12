import { describe, test, expect, beforeEach, vi } from "vitest";

// The counters that stand between a family and someone else's invoice.
//
// Every bug this file guards against is SILENT. Nothing throws, nothing
// renders differently, no test elsewhere goes red — the feature simply
// stops working sometime after lunch, or an invoice arrives. They are
// exactly the bugs that need a test, and none of them needs Redis:
// `getRedis` is the single seam, so a Map and a few closures are enough
// to drive every branch that decides whether money may be spent.

const store = new Map<string, number>();
const ttls = new Map<string, number>();
/** Flipped by a test to simulate an Upstash blip on the TTL calls only. */
let ttlFails = false;
let expireCalls = 0;

const fakeRedis = {
  ping: async () => "PONG",
  incrby: async (key: string, by: number) => {
    const next = (store.get(key) ?? 0) + by;
    store.set(key, next);
    return next;
  },
  expire: async (key: string, seconds: number) => {
    if (ttlFails) throw new Error("upstash blip");
    expireCalls += 1;
    ttls.set(key, seconds);
    return 1;
  },
  ttl: async (key: string) => {
    if (ttlFails) throw new Error("upstash blip");
    return ttls.has(key) ? ttls.get(key)! : -1;
  },
};

vi.mock("@/lib/ratelimit", () => ({ getRedis: () => fakeRedis }));
vi.mock("@/lib/logger", () => ({
  default: { info: () => {}, warn: () => {}, error: () => {} },
}));

const { spendDailyBudget, refundDailyBudget } = await import("../spend-guard");

const KEY = "reunion-stream-min:tree-1";
const CEILING = 30;
const PER_SESSION = 5;

beforeEach(() => {
  store.clear();
  ttls.clear();
  ttlFails = false;
  expireCalls = 0;
});

describe("spendDailyBudget", () => {
  test("the first spend of the day starts the day", async () => {
    expect(await spendDailyBudget(KEY, PER_SESSION, CEILING)).toBe(true);
    expect(store.get(KEY)).toBe(5);
    expect(ttls.get(KEY)).toBe(86_400);
  });

  // The day has to actually END. Re-issuing the TTL on every call slides
  // the window forward, so a tree that keeps trying pushes its own reset
  // another 24 hours out and the budget stops being daily.
  test("does not re-extend the day on later spends", async () => {
    await spendDailyBudget(KEY, PER_SESSION, CEILING);
    await spendDailyBudget(KEY, PER_SESSION, CEILING);
    await spendDailyBudget(KEY, PER_SESSION, CEILING);
    expect(expireCalls).toBe(1);
    expect(store.get(KEY)).toBe(15);
  });

  // A refusal must cost nothing. The increment happens before the ceiling
  // is known, so a rejected request has to hand its units back — or failed
  // attempts pile up against a counter that is already over and the tree
  // can never come back under it.
  test("a refusal is refunded, so repeated attempts do not inflate the day", async () => {
    for (let i = 0; i < 6; i += 1) {
      expect(await spendDailyBudget(KEY, PER_SESSION, CEILING)).toBe(true);
    }
    expect(store.get(KEY)).toBe(30);

    for (let i = 0; i < 5; i += 1) {
      expect(await spendDailyBudget(KEY, PER_SESSION, CEILING)).toBe(false);
    }
    // Still exactly the ceiling — not 55.
    expect(store.get(KEY)).toBe(30);
  });

  // The one that cost a tree its whole day: TTL housekeeping shared a
  // try/catch with the INCRBY, so a three-second blip on `ttl` jumped past
  // the refund — units charged AND the caller told the budget was spent.
  test("a Redis blip during TTL housekeeping does not spend the day", async () => {
    await spendDailyBudget(KEY, PER_SESSION, CEILING);
    ttlFails = true;
    expect(await spendDailyBudget(KEY, PER_SESSION, CEILING)).toBe(true);
    expect(store.get(KEY)).toBe(10);
  });

  test("a failed INCRBY refuses the spend rather than guessing", async () => {
    const broken = {
      ...fakeRedis,
      incrby: async () => {
        throw new Error("down");
      },
    };
    const mod = await import("@/lib/ratelimit");
    const spy = vi.spyOn(mod, "getRedis").mockReturnValue(broken as never);
    expect(await spendDailyBudget(KEY, PER_SESSION, CEILING)).toBe(false);
    spy.mockRestore();
  });
});

describe("refundDailyBudget", () => {
  // What makes the per-tree minute budget measure MINUTES rather than
  // SESSIONS: a stream charges five up front and hands back what it never
  // used when it closes cleanly.
  test("hands back the unused part of a session", async () => {
    await spendDailyBudget(KEY, PER_SESSION, CEILING);
    await refundDailyBudget(KEY, 3);
    expect(store.get(KEY)).toBe(2);
  });
});
