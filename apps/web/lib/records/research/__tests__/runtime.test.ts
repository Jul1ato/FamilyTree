import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ publish: vi.fn(), client: vi.fn(), from: vi.fn(), verify: vi.fn() }));
vi.mock("@upstash/qstash", () => ({
  Client: class { constructor(options: unknown) { mocks.client(options); } publishJSON = mocks.publish; },
  Receiver: class { verify = mocks.verify; },
}));
vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({ from: mocks.from }) }));
import { dispatchJob, verifyDelivery } from "../runtime";
beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries({ QSTASH_TOKEN: "token", QSTASH_CURRENT_SIGNING_KEY: "current", QSTASH_NEXT_SIGNING_KEY: "next", QSTASH_URL: "https://qstash-eu-central-1.upstash.io", RECORDS_WORKER_URL: "https://staging.example/api/records/worker", VERCEL_AUTOMATION_BYPASS_SECRET: "test-bypass" })) vi.stubEnv(key, value);
  const chain = { select: () => chain, eq: () => chain, update: () => chain, maybeSingle: async () => ({ data: { status: "queued", generation: 7 } }) };
  mocks.from.mockReturnValue(chain);
});
it("uses the regional queue and forwards protection credentials only as headers", async () => {
  await dispatchJob("job");
  expect(mocks.client).toHaveBeenCalledWith({ token: "token", baseUrl: "https://qstash-eu-central-1.upstash.io", retry: { retries: 1 } });
  expect(mocks.publish).toHaveBeenCalledWith({ url: "https://staging.example/api/records/worker", body: { jobId: "job", generation: 7 }, retries: 3, headers: { "x-vercel-protection-bypass": "test-bypass" } });
});
it("rejects invalid signatures even when a deployment bypass was configured", async () => {
  mocks.verify.mockRejectedValue(new Error("bad signature"));
  expect(await verifyDelivery("{}", "invalid")).toBe(false);
  expect(mocks.verify).toHaveBeenCalledWith({ body: "{}", signature: "invalid", url: "https://staging.example/api/records/worker" });
});
