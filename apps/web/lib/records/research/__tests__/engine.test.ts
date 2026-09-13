import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyState } from "../contracts";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  complete: vi.fn(),
  search: vi.fn(),
  checkpoint: vi.fn(),
  dispatch: vi.fn(),
  rows: {} as Record<string, unknown>,
  writes: [] as Array<{ table: string; value: unknown }>,
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({ rpc: mocks.rpc, from: mocks.from }),
}));
vi.mock("@/lib/ai/complete", () => ({ complete: mocks.complete, fallbackReason: () => null }));
vi.mock("@/lib/ai/client", () => ({ AI_MODEL_LIGHT: "test-model" }));
vi.mock("../runtime", () => ({
  researchEnabled: () => true,
  dispatchJob: mocks.dispatch,
}));
vi.mock("../search", () => ({ searchArchive: mocks.search }));
vi.mock("../service", () => ({
  evidenceFor: async () => [],
  latestEvidence: (rows: unknown) => rows,
  hydrateEvidence: vi.fn(),
  checkpoint: mocks.checkpoint,
}));
import { runResearchStep, workerContext } from "../engine";

const personId = "11111111-1111-4111-8111-111111111111";
const investigationId = "22222222-2222-4222-8222-222222222222";
const action = {
  action: "finish",
  explanation: "No verified identity yet.",
  query: null,
  hitKey: null,
  translation: null,
  language: null,
  evidenceId: null,
  assessments: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.writes = [];
  vi.stubEnv("RECORDS_MODEL_CALL_CEILING_CENTS", "10");
  mocks.rows = {
    research_investigations: {
      id: investigationId,
      tree_id: "tree",
      person_id: personId,
      created_by: "owner",
      context_ids: [personId],
      state: emptyState(),
      revision: 1,
      title: "Find parents",
    },
    memberships: { role: "owner" },
    persons: [
      {
        id: personId,
        name: "Jan",
        first_name: "Jan",
        surname: "",
        gender: "M",
        alive: false,
        updated_at: "2026-01-01",
        birth_date: "1800",
        death_date: "1870",
      },
    ],
    relations: [],
    tree_ai_settings: null,
    research_review_drafts: [],
    research_jobs: { id: "job" },
  };
  mocks.from.mockImplementation((table: string) => {
    let range: [number, number] | null = null;
    const result = () => {
      const rows = mocks.rows[table];
      return Promise.resolve({ data: Array.isArray(rows) && range ? rows.slice(range[0], range[1] + 1) : rows,
        error: null, count: Array.isArray(rows) ? rows.length : 1 });
    };
    const chain: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) => result().then(resolve),
    };
    for (const method of ["select", "eq", "in", "limit", "order"])
      chain[method] = () => chain;
    chain.range = (from: number, to: number) => { range = [from, to]; return chain; };
    chain.update = (value: unknown) => {
      mocks.writes.push({ table, value });
      return chain;
    };
    chain.single = result;
    chain.maybeSingle = result;
    return chain;
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data:
      name === "research_claim_job"
        ? [
            {
              id: "job",
              investigation_id: investigationId,
              created_by: "owner",
              tier: "standard",
              generation: 0,
              searches: 0,
              models: 0,
              hydrations: 0,
            },
          ]
        : true,
    error: null,
  }));
  mocks.complete.mockResolvedValue({
    text: JSON.stringify({ decision: action }),
    usage: {},
    refusal: null,
  });
});

describe("bounded background orchestration", () => {
  it("ignores duplicate deliveries without spending or calling a model", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    await runResearchStep("job", 0);
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("rechecks membership before any external request", async () => {
    mocks.rows.memberships = null;
    await runResearchStep("job", 0);
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.writes).toContainEqual({
      table: "research_jobs",
      value: expect.objectContaining({
        error: "access_revoked",
        status: "partial",
      }),
    });
  });
  it("stops before a model call when its atomic reservation fails", async () => {
    const original = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation((name, args) =>
      name === "research_reserve"
        ? Promise.resolve({ data: false })
        : original(name, args),
    );
    await runResearchStep("job", 0);
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.writes).toContainEqual({
      table: "research_jobs",
      value: expect.objectContaining({ error: "budget_reached" }),
    });
  });
  it("saves an unresolved outcome and terminates after one bounded step", async () => {
    await runResearchStep("job", 0);
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(mocks.checkpoint).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: action.explanation }),
      "finish",
      expect.anything(),
      expect.objectContaining({ status: "complete", jobId: "job" }),
    );
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("preserves an archive outage as an incomplete attempt and stops with a recoverable status", async () => {
    mocks.complete.mockResolvedValue({
      text: JSON.stringify({ decision: {
        ...action,
        action: "search",
        query: { text: "Jan" },
      } }),
      usage: {},
    });
    mocks.search.mockRejectedValue(new Error("outage"));
    await runResearchStep("job", 0);
    expect(mocks.checkpoint).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        searches: [expect.objectContaining({ status: "unavailable" })],
      }),
      "search",
      expect.anything(),
      expect.objectContaining({ status: "partial" }),
    );
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});

it("restricts AI archive filters to source-grounded institution codes", async () => {
  await runResearchStep("job", 0);
  const req = mocks.complete.mock.calls[0][0];
  const variants = req.jsonSchema.properties.decision.anyOf;
  const search = variants.find((s: { properties: { action: { const: string } } }) => s.properties.action.const === "search");
  expect(search.properties.query.properties.archive).toMatchObject({ enum: [""] });
  expect(variants.map((s: { properties: { action: { const: string } } }) => s.properties.action.const)).toEqual(["search", "finish"]);
});

describe("large-tree worker context", () => {
  it("retains a selected relative beyond the first thousand rows and proceeds to AI", async () => {
    const target = (mocks.rows.persons as any[])[0];
    mocks.rows.persons = [...Array.from({ length: 1000 }, (_, n) => ({ ...target, id: `other-${n}` })), target];
    await runResearchStep("job", 0);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(mocks.writes.some(write => (write.value as any).error === "context_no_longer_visible")).toBe(false);
  });
  it("reads relations after the first page and excludes edges to absent people", async () => {
    mocks.rows.relations = [...Array.from({ length: 1000 }, () => ({ person1_id: "absent", person2_id: personId, kind: "parent_child" })), { person1_id: personId, person2_id: personId, kind: "parent_child" }];
    expect((await workerContext("tree")).relations).toHaveLength(1);
  });
});

describe("scoped research",()=>{
  it("stops Polish-only record coverage before any model or Dutch search",async()=>{
    const original=mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async(name,args)=>{
      const response=await original(name,args);
      if(name==="research_claim_job")response.data[0]={...response.data[0],accounting_version:2,locale:"en",research_scope:{countries:["PL"],automated:[],leads:[{kind:"burial_lead",text:"Kołobrzeg"}]}};
      return response;
    });
    await runResearchStep("job",0);
    expect(mocks.complete).not.toHaveBeenCalled();expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.writes).toContainEqual({table:"research_jobs",value:expect.objectContaining({error:"source_coverage_unavailable",status:"partial"})});
  });
  it("passes explicit English and target-first notes even when source notes are Dutch",async()=>{
    const rows=mocks.rows.persons as Array<Record<string,unknown>>;
    rows[0].notes="Geboortegegevens uit Nederland";
    const original=mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async(name,args)=>{
      const response=await original(name,args);
      if(name==="research_claim_job")response.data[0]={...response.data[0],accounting_version:2,locale:"en",research_scope:{countries:["NL"],automated:["openarch"],leads:[]}};
      return response;
    });
    await runResearchStep("job",0);
    const request=mocks.complete.mock.calls[0][0];
    expect(request.system).toContain("in English");
    const input=JSON.parse(request.messages[0].content);
    expect(input.family[0]).toMatchObject({id:personId,notes:"Geboortegegevens uit Nederland"});
    expect(input.researchScope.countries).toEqual(["NL"]);
    expect(mocks.checkpoint).toHaveBeenCalledOnce();
  });
});


it("stops a stale checkpoint without dispatching another step", async () => {
  mocks.checkpoint.mockRejectedValueOnce(new Error("stale_investigation"));
  await runResearchStep("job", 0);
  expect(mocks.checkpoint).toHaveBeenCalledOnce();
  expect(mocks.dispatch).not.toHaveBeenCalled();
  expect(mocks.writes).toContainEqual({ table: "research_jobs", value: expect.objectContaining({
    status: "partial", error: "stale_investigation", lease_token: null, lease_until: null,
  }) });
});
