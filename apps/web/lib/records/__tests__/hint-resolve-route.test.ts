import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ role: "editor", status: "new", people: [] as any[], jobs: [] as Array<() => Promise<void>>,
  hydrate: vi.fn(), remember: vi.fn(), update: vi.fn(), plan: { persons: [{ unambiguous: true, suggestion: { kind: "match", personId: "person" }, fieldUpdates: { birthPlace: "Delft" } }] } }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (job: () => Promise<void>) => m.jobs.push(job) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
  from: (table: string) => { const query: any = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: table === "memberships" ? { role: m.role } : { id: "hint", person_id: "person", provider: "openarch", external_id: "archive:abc", url: "https://example.test/source", status: m.status, summary: { eventplace: "Delft" } }, error: null }) }; return query; },
}) }));
vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({ from: () => { const query: any = { update: (value: unknown) => { m.update(value); return query; }, eq: () => query, then: (resolve: (v: unknown) => void) => resolve({ error: null }) }; return query; } }) }));
vi.mock("@/lib/supabase/ensure-session", () => ({ ensureFreshSession: async () => {} }));
vi.mock("@/lib/api/csrf", () => ({ rejectCrossSite: () => null }));
vi.mock("@/lib/ratelimit", () => ({ hintResolveRateLimit: { limit: async () => ({ success: true }) } }));
vi.mock("@/lib/records/review-persons", () => ({ fetchReviewPersons: async () => m.people }));
vi.mock("@/lib/records/resolve-hydration", () => ({ resolveHydration: m.hydrate }));
vi.mock("@/lib/records/hydrate-cache", () => ({ rememberHydrated: m.remember }));
vi.mock("@/lib/records/to-plan", () => ({ extractionToPlan: () => m.plan, pinnedRefFor: () => undefined }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { POST } from "@/app/api/trees/[treeId]/hints/[hintId]/resolve/route";
const request = () => POST(new NextRequest("https://example.test/api/resolve", { method: "POST" }), { params: Promise.resolve({ treeId: "00000000-0000-4000-8000-000000000001", hintId: "00000000-0000-4000-8000-000000000002" }) });
beforeEach(() => { vi.clearAllMocks(); m.jobs = []; m.role = "editor"; m.status = "new"; m.people = [{ id: "person", alive: false, isPlaceholder: false }]; m.hydrate.mockResolvedValue({ value: { record: {}, archiveScan: null }, cached: false }); });
describe("hint resolve authorization and persistence", () => {
  it("denies viewers before contacting the archive", async () => {
    m.role = "viewer";
    expect((await request()).status).toBe(403);
    expect(m.hydrate).not.toHaveBeenCalled();
  });
  it("rejects already-decided hints before contacting the archive", async () => {
    m.status = "accepted";
    expect((await request()).status).toBe(409);
    expect(m.hydrate).not.toHaveBeenCalled();
  });
  it("does not return a plan or save assertions for an invisible person", async () => {
    m.people = [];
    expect((await request()).status).toBe(404);
    expect(m.jobs).toHaveLength(0);
  });
  it("preserves the original link on a provider failure", async () => {
    m.hydrate.mockResolvedValue({ error: "provider_unavailable" });
    const response = await request();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ url: "https://example.test/source" });
  });
  it("returns timing and reliably schedules cache and authorized fact persistence", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("Server-Timing")).toMatch(/^resolve;dur=/);
    expect(m.jobs).toHaveLength(2);
    await Promise.all(m.jobs.map(job => job()));
    expect(m.remember).toHaveBeenCalledTimes(1);
    expect(m.update).toHaveBeenCalledWith({ summary: { eventplace: "Delft", extractedFacts: { birthPlace: "Delft" } } });
  });
});
