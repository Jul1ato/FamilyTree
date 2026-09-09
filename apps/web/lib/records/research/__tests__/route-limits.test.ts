import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  ai: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@/lib/ratelimit", () => ({
  aiEnrichRateLimit: { limit: mocks.ai },
  personUpdateRateLimit: { limit: mocks.write },
  treePayloadRateLimit: { limit: mocks.read },
  getRedis: () => null,
}));
vi.mock("../runtime", () => ({
  researchEnabled: () => true,
  queueConfigured: () => true,
  dispatchJob: vi.fn(),
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("../access", () => {
  class ResearchError extends Error {
    constructor(
      message: string,
      public status = 400,
    ) {
      super(message);
    }
  }
  return {
    ResearchError,
    researchAccess: async () => ({ db: {}, user: { id: "user" } }),
    readInvestigation: async () => ({
      id: "11111111-1111-4111-8111-111111111111",
      revision: 1,
      person_id: "person",
    }),
    readBody: (req: Request) => req.json(),
    contextFor: vi.fn(),
    errorResponse: (e: Error & { status?: number }) =>
      Response.json({ error: e.message }, { status: e.status ?? 500 }),
  };
});
import { POST } from "@/app/api/trees/[treeId]/records/research/route";
const id = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ai.mockResolvedValue({ success: false });
  mocks.write.mockResolvedValue({ success: true });
  mocks.rpc.mockResolvedValue({ data: { id }, error: null });
  mocks.from.mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "update"])
      chain[method] = () => chain;
    chain.maybeSingle = async () => ({
      data: table === "research_jobs" ? null : { version: 2 },
      error: null,
    });
    return chain;
  });
});
const call = (body: unknown) =>
  POST(
    new Request("https://example.test/api", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ treeId: id }) },
  );
it("does not charge review autosaves against the three-per-minute AI run limit", async () => {
  const response = await call({
    action: "draft",
    id,
    revision: 1,
    draftId: id,
    draftVersion: 1,
    selections: {
      persons: {},
      relations: [],
      events: [],
      source: { title: "Source", citation: "", url: "" },
    },
  });
  expect(response.status).toBe(200);
  expect(mocks.write).toHaveBeenCalledOnce();
  expect(mocks.ai).not.toHaveBeenCalled();
});
it("still applies the tight AI run limit before dispatch", async () => {
  const response = await call({
    action: "run",
    id,
    revision: 1,
    requestId: id,
  });
  expect(response.status).toBe(429);
  expect(mocks.ai).toHaveBeenCalledOnce();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("allows an authenticated cancellation even after mutation limits are exhausted", async () => {
  mocks.write.mockResolvedValue({ success: false });
  const response = await call({ action: "cancel", id, revision: 1 });
  expect(response.status).toBe(200);
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledWith("research_cancel", { p_id: id });
});
