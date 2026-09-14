import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ access: vi.fn(), from: vi.fn(), limit: vi.fn(), investigation: vi.fn(), enabled: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ treePayloadRateLimit: { limit: mocks.limit }, personUpdateRateLimit: { limit: vi.fn() } }));
vi.mock("@/lib/records/research/runtime", () => ({ researchEnabled: () => true, queueConfigured: () => false }));
vi.mock("@/lib/records/branches/service", () => ({ branchesEnabled: mocks.enabled, prepareBranch: vi.fn(), saveBranch: vi.fn() }));
vi.mock("@/lib/records/research/access", () => {
  class ResearchError extends Error { constructor(message: string, public status = 400) { super(message); } }
  return { ResearchError, researchAccess: mocks.access, readInvestigation: mocks.investigation, readBody: vi.fn(),
    errorResponse: (e: Error & { status?: number }) => Response.json({ error: e.message }, { status: e.status ?? 500 }) };
});
import { GET } from "@/app/api/trees/[treeId]/records/branches/route";
const calls: Array<[string, string, ...unknown[]]> = [];
beforeEach(() => {
  vi.clearAllMocks(); calls.length = 0;
  mocks.enabled.mockReturnValue(true);
  mocks.access.mockResolvedValue({ db: { from: mocks.from }, user: { id: "member" } });
  mocks.limit.mockResolvedValue({ success: true });
  mocks.from.mockImplementation((table: string) => {
    const result = { data: table === "branch_proposals" ? [{ id: "branch", version: 1 }] : { enabled: true }, error: null };
    const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
    for (const method of ["select", "eq", "order", "limit", "maybeSingle"]) chain[method] = (...args: unknown[]) => { calls.push([table, method, ...args]); return chain; };
    return chain;
  });
});
const get = (query = "") => GET(new Request(`https://example.test/api?${query}`), { params: Promise.resolve({ treeId: "tree" }) });
it("reads branch cards and settings under one current membership check", async () => {
  const response = await get("includeSettings=1&investigation=investigation");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, enabled: true, branches: [{ id: "branch", version: 1 }], settings: { available: true, enabled: true, queueConfigured: false } });
  expect(mocks.access).toHaveBeenCalledExactlyOnceWith("tree");
  expect(mocks.investigation).toHaveBeenCalledWith(expect.anything(), "tree", "investigation");
  expect(calls).toContainEqual(["branch_proposals", "eq", "tree_id", "tree"]);
  expect(calls).toContainEqual(["branch_proposals", "eq", "investigation_id", "investigation"]);
  expect(calls).toContainEqual(["branch_discovery_settings", "eq", "tree_id", "tree"]);
  expect(calls).toContainEqual(["branch_proposals", "limit", 30]);
});
it("keeps the existing list response and skips settings unless requested", async () => {
  expect(await (await get()).json()).toEqual({ ok: true, enabled: true, branches: [{ id: "branch", version: 1 }] });
  expect(mocks.from).toHaveBeenCalledExactlyOnceWith("branch_proposals");
});
it("rejects revoked access before reading either table", async () => {
  mocks.access.mockRejectedValue(Object.assign(new Error("forbidden"), { status: 403 }));
  expect((await get("includeSettings=1")).status).toBe(403);
  expect(mocks.from).not.toHaveBeenCalled();
});
it("keeps disabled discovery unavailable without querying settings", async () => {
  mocks.enabled.mockReturnValue(false);
  expect(await (await get("includeSettings=1")).json()).toEqual({ ok: true, enabled: false, branches: [], settings: { available: false } });
  expect(mocks.from).not.toHaveBeenCalled();
});
it("retains the read rate limit on the combined request", async () => {
  mocks.limit.mockResolvedValue({ success: false });
  expect((await get("includeSettings=1")).status).toBe(429);
  expect(mocks.from).not.toHaveBeenCalled();
});
