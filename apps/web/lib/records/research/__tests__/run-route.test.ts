import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  cookie: "en",
  v2: true,
  dispatch: vi.fn(),
}));
const personId = "11111111-1111-4111-8111-111111111111",
  id = "22222222-2222-4222-8222-222222222222",
  job = "33333333-3333-4333-8333-333333333333";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: m.cookie }) }),
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({ rpc: m.rpc, from: m.from }),
}));
vi.mock("../runtime", () => ({
  researchEnabled: () => true,
  researchV2Enabled: () => m.v2,
  queueConfigured: () => true,
  dispatchJob: m.dispatch,
}));
vi.mock("@/lib/ratelimit", () => {
  const limiter = { limit: async () => ({ success: true }) };
  return {
    aiEnrichRateLimit: limiter,
    personUpdateRateLimit: limiter,
    treePayloadRateLimit: limiter,
  };
});
vi.mock("../access", () => ({
  ResearchError: class extends Error {
    constructor(
      message: string,
      public status = 400,
    ) {
      super(message);
    }
  },
  errorResponse: (e: Error & { status?: number }) =>
    Response.json({ error: e.message }, { status: e.status ?? 500 }),
  researchAccess: async () => ({ db: { from: m.from }, user: { id: "owner" } }),
  readBody: (request: Request) => request.json(),
  readInvestigation: async () => ({
    id: "22222222-2222-4222-8222-222222222222",
    tree_id: "tree",
    person_id: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Find birth",
    context_ids: [],
    state: {},
  }),
  contextFor: async () => ({
    persons: [{ id: "11111111-1111-4111-8111-111111111111", name: "Antoni" }],
    settings: { enabledProviders: ["openarch"] },
  }),
}));
vi.mock("../scope-server", () => ({
  personResearchScope: async (
    _db: unknown,
    person: unknown,
    objective: string,
    _enabled: unknown,
    override: unknown,
  ) => ({
    target: person,
    objective,
    countries: ["PL"],
    automated: [],
    override: override ?? {},
  }),
}));
import { POST } from "@/app/api/trees/[treeId]/records/research/route";
beforeEach(() => {
  vi.clearAllMocks();
  m.v2 = true;
  m.cookie = "en";
  m.rpc.mockResolvedValue({ data: { id }, error: null });
  m.from.mockImplementation((table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      maybeSingle: async () => ({
        data: table === "profiles" ? { locale: "nl" } : null,
        error: null,
      }),
    };
    return chain;
  });
});
function run(extra: Record<string, unknown> = {}) {
  return POST(
    new Request("https://app.test/api/research", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "run",
        id,
        requestId: job,
        revision: 1,
        ...extra,
      }),
    }),
    { params: Promise.resolve({ treeId: "tree" }) },
  );
}
it("snapshots a custom maximum, authenticated English preference and scope", async () => {
  expect(
    (
      await run({
        budgetCents: 125,
        geographicOverride: { country: "PL" },
        locale: "nl",
      })
    ).status,
  ).toBe(200);
  expect(m.rpc).toHaveBeenCalledWith(
    "research_start_v2",
    expect.objectContaining({
      p_budget: 125,
      p_locale: "en",
      p_scope: expect.objectContaining({
        countries: ["PL"],
        target: expect.objectContaining({ id: personId }),
      }),
    }),
  );
  expect(m.dispatch).toHaveBeenCalledWith(job);
});
it("preserves standard and deep defaults", async () => {
  await run();
  expect(m.rpc.mock.calls[0][1].p_budget).toBe(50);
  await run({ tier: "deep" });
  expect(m.rpc.mock.calls[1][1].p_budget).toBe(300);
});
it("rejects invalid custom budgets before database or queue writes", async () => {
  expect((await run({ budgetCents: 1001 })).status).toBe(400);
  expect(m.rpc).not.toHaveBeenCalled();
  expect(m.dispatch).not.toHaveBeenCalled();
});
it("returns the daily-limit reason without dispatching", async () => {
  m.rpc.mockResolvedValue({
    data: null,
    error: { message: "tree_daily_budget_reached" },
  });
  const result = await run({ budgetCents: 1000 });
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error: "tree_daily_budget_reached" });
  expect(m.dispatch).not.toHaveBeenCalled();
});
it("retains legacy creation while the feature flag is off", async () => {
  m.v2 = false;
  await run();
  expect(m.rpc).toHaveBeenCalledWith(
    "research_start",
    expect.not.objectContaining({ p_budget: expect.anything() }),
  );
  expect((await run({ budgetCents: 125 })).status).toBe(409);
});
it("links continuation to its explicitly selected additional budget", async () => {
  const previous = "44444444-4444-4444-8444-444444444444";
  await run({ budgetCents: 200, previousJobId: previous });
  expect(m.rpc).toHaveBeenCalledWith(
    "research_start_v2",
    expect.objectContaining({ p_previous: previous, p_budget: 200 }),
  );
});
