import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
  limit: vi.fn(),
  deliver: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: mocks.rpc,
    auth: { getUser: mocks.getUser },
  }),
}));
vi.mock("@/lib/supabase/ensure-session", () => ({
  ensureFreshSession: async () => {},
}));
vi.mock("@/lib/ratelimit", () => ({
  collaborationReadRateLimit: { limit: mocks.limit },
  collaborationWriteRateLimit: { limit: mocks.limit },
}));
vi.mock("@/lib/collaboration/delivery", () => ({
  deliverCollaboration: mocks.deliver,
}));
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
import { POST } from "@/app/api/trees/[treeId]/collaboration/route";
const treeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function request(
  action = "inbox",
  data: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return new NextRequest(
    `https://tree.example/api/trees/${treeId}/collaboration`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ action, data }),
    },
  );
}
const params = { params: Promise.resolve({ treeId }) };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({
    data: { user: { id: "trusted-session-user" } },
  });
  mocks.limit.mockResolvedValue({ success: true });
  mocks.rpc.mockResolvedValue({ data: { unread: 0, items: [] }, error: null });
});
describe("collaboration API boundary", () => {
  it("rejects cross-site writes before accessing the database", async () => {
    const res = await POST(
      request("post", {}, { "sec-fetch-site": "cross-site" }),
      params,
    );
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("requires a verified user", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(request(), params)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("rate limits against the session user rather than a supplied ID", async () => {
    mocks.limit.mockResolvedValue({ success: false });
    expect(
      (await POST(request("post", { userId: "someone-else" }), params)).status,
    ).toBe(429);
    expect(mocks.limit).toHaveBeenCalledWith("trusted-session-user");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("maps database denial without leaking its private message", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Private person name" },
    });
    const response = await POST(request(), params);
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("Private person name");
    expect(mocks.deliver).not.toHaveBeenCalled();
  });
  it("returns private uncached results and dispatches durable events after commit", async () => {
    const response = await POST(
      request("post", { body: "Why?", requestId: "operation" }),
      params,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.rpc).toHaveBeenCalledWith("collaboration_api", {
      p_tree: treeId,
      p_action: "post",
      p_data: { body: "Why?", requestId: "operation" },
    });
    expect(mocks.deliver).toHaveBeenCalledWith(treeId);
  });
  it("rejects unknown operations", async () => {
    expect((await POST(request("arbitrarySql"), params)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
