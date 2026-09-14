import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  payload: vi.fn(),
  cache: new Map<string, unknown>(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.client,
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: vi.fn(),
}));
vi.mock("@/lib/tree/fetch", () => ({ fetchRawPayload: mocks.payload }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    const id = JSON.stringify(key);
    if (mocks.cache.has(id)) return mocks.cache.get(id);
    const value = await fn();
    mocks.cache.set(id, value);
    return value;
  },
}));
import { loadInsightsStatistics, loadInsights } from "../server";
import { querySchema } from "../types";
const tree = "11111111-1111-4111-8111-111111111111";
const query = querySchema.parse({});
let counter = 1;
let scope = "editor:1";
function database(member: object | null = { role: "editor" }, user = "user") {
  const membership = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: member }),
  };
  const events = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: [] }),
  };
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: user } } }),
    },
    from: vi.fn((table: string) =>
      table === "memberships" ? membership : events,
    ),
    rpc: vi.fn(async () => ({
      data: { insights: String(counter), graph: String(counter), scope },
    })),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.cache.clear();
  counter = 1;
  scope = "editor:1";
  mocks.client.mockResolvedValue(database());
  mocks.payload.mockResolvedValue({ persons: [], relations: [] });
});
it("reuses compact statistics across topics but reauthorizes every cache hit", async () => {
  const first = await loadInsightsStatistics(tree, query);
  const second = await loadInsightsStatistics(tree, {
    ...query,
    topic: "ages",
  } as typeof query);
  expect(second.snapshotVersion).toBe(first.snapshotVersion);
  expect(mocks.payload).toHaveBeenCalledTimes(1);
  expect(mocks.client).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(first.snapshot)).not.toContain("personIds");
  mocks.client.mockResolvedValue(database(null));
  await expect(loadInsightsStatistics(tree, query)).rejects.toMatchObject({
    status: 403,
  });
});
it("isolates users, access revisions, data revisions and UTC date", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-14T12:00:00Z"));
  try {
    const keys = new Set<string>();
    keys.add((await loadInsightsStatistics(tree, query)).snapshotVersion);
    counter++;
    keys.add((await loadInsightsStatistics(tree, query)).snapshotVersion);
    scope = "viewer:2";
    keys.add((await loadInsightsStatistics(tree, query)).snapshotVersion);
    mocks.client.mockResolvedValue(
      database({ role: "viewer" }, "another-user"),
    );
    keys.add((await loadInsightsStatistics(tree, query)).snapshotVersion);
    vi.setSystemTime(new Date("2026-09-15T00:00:00Z"));
    keys.add((await loadInsightsStatistics(tree, query)).snapshotVersion);
    expect(keys.size).toBe(5);
    expect(mocks.payload).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
  }
});
it("coalesces simultaneous calculations", async () => {
  let release!: (value: unknown) => void;
  mocks.payload.mockReturnValue(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const a = loadInsightsStatistics(tree, query),
    b = loadInsightsStatistics(tree, query);
  await vi.waitFor(() => expect(mocks.payload).toHaveBeenCalledTimes(1));
  release({ persons: [], relations: [] });
  expect((await a).snapshotVersion).toBe((await b).snapshotVersion);
});
it("discards a moving snapshot and retries once, without caching mixed data", async () => {
  mocks.payload.mockImplementation(async () => {
    counter++;
    return { persons: [], relations: [] };
  });
  await expect(loadInsightsStatistics(tree, query)).rejects.toMatchObject({
    status: 409,
    message: "snapshot_changed",
  });
  expect(mocks.payload).toHaveBeenCalledTimes(2);
  expect(mocks.cache.size).toBe(0);
});
it("rejects stale evidence before loading genealogy", async () => {
  const old = await loadInsightsStatistics(tree, query);
  counter++;
  mocks.payload.mockClear();
  await expect(
    loadInsights(tree, query, old.snapshotVersion),
  ).rejects.toMatchObject({ status: 409, message: "snapshot_changed" });
  expect(mocks.payload).not.toHaveBeenCalled();
});
it("never caches a failed calculation", async () => {
  mocks.payload.mockRejectedValueOnce(new Error("unavailable"));
  await expect(loadInsightsStatistics(tree, query)).rejects.toThrow(
    "unavailable",
  );
  expect(mocks.cache.size).toBe(0);
  await expect(loadInsightsStatistics(tree, query)).resolves.toHaveProperty(
    "snapshotVersion",
  );
});
