import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ complete: vi.fn(), getUser: vi.fn(), member: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/ai/client", () => ({ aiConfigured: () => true, AI_MODEL_LIGHT: "test" }));
vi.mock("@/lib/ai/complete", () => ({ complete: mocks.complete }));
vi.mock("@/lib/ratelimit", () => ({ contentTranslationRateLimit: { limit: mocks.limit }, contentTranslationDailyRateLimit: { limit: mocks.limit } }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: mocks.getUser },
  from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: mocks.member }) }) }) }),
}) }));
import { POST } from "@/app/api/trees/[treeId]/translate/route";
const params = Promise.resolve({ treeId: "12345678-1234-4234-8234-123456789abc" });
function request(body: unknown = { texts: ["Vermoedelijk geboren in Leiden."] }) {
  return new NextRequest("http://localhost/api/translate", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "reader" } } });
  mocks.member.mockResolvedValue({ data: { role: "viewer" }, error: null });
  mocks.limit.mockResolvedValue({ success: true });
  mocks.complete.mockResolvedValue({ refusal: false, text: JSON.stringify({ texts: ["Probably born in Leiden."] }) });
});
it("allows a tree reader to translate and preserves the source in the translation request", async () => {
  const response = await POST(request(), { params });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ texts: ["Probably born in Leiden."] });
  expect(mocks.complete.mock.calls[0][0].messages[0].content).toBe(JSON.stringify({ texts: ["Vermoedelijk geboren in Leiden."] }));
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("does not translate for unauthenticated users or nonmembers", async () => {
  mocks.getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await POST(request(), { params })).status).toBe(401);
  mocks.member.mockResolvedValueOnce({ data: null, error: null });
  expect((await POST(request(), { params })).status).toBe(403);
  expect(mocks.complete).not.toHaveBeenCalled();
});
it("rejects oversized batches and malformed bodies", async () => {
  for (const body of [null, { texts: [] }, { texts: ["a".repeat(12001)] }, { texts: ["a".repeat(7000), "b".repeat(7000)] }]) {
    expect((await POST(request(body), { params })).status).toBe(400);
  }
  expect(mocks.complete).not.toHaveBeenCalled();
});
it("rejects incomplete output and refusals instead of presenting them as translations", async () => {
  mocks.complete.mockResolvedValueOnce({ refusal: false, text: '{"texts":[]}' });
  expect((await POST(request(), { params })).status).toBe(502);
  mocks.complete.mockResolvedValueOnce({ refusal: true, text: "" });
  expect((await POST(request(), { params })).status).toBe(502);
});
it("honors rate limits before calling the model", async () => {
  mocks.limit.mockResolvedValueOnce({ success: false });
  expect((await POST(request(), { params })).status).toBe(429);
  expect(mocks.complete).not.toHaveBeenCalled();
});

it("accepts Polish as a translation target and rejects unsupported languages", async () => {
  expect((await POST(request({ texts: ["Geboren in Leiden."], locale: "pl" }), { params })).status).toBe(200);
  expect(mocks.complete.mock.calls[0][0].system).toContain("accurate Polish");
  expect((await POST(request({ texts: ["Geboren in Leiden."], locale: "de" }), { params })).status).toBe(400);
});
