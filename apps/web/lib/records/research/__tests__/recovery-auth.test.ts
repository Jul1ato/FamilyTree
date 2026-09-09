import { beforeEach, expect, it, vi } from "vitest";
vi.mock("../runtime", () => ({ researchEnabled: () => false, queueConfigured: () => true, dispatchJob: vi.fn() }));
import { GET } from "@/app/api/cron/records-research/route";
beforeEach(() => {
  vi.stubEnv("RECORDS_CRON_SECRET", "records-only-secret");
  vi.stubEnv("CRON_SECRET", "existing-cron-secret");
});
it("accepts the dedicated recovery secret and preserves the existing cron credential", async () => {
  for (const secret of ["records-only-secret", "existing-cron-secret"]) {
    const response = await GET(new Request("https://example.test/api/cron/records-research", { headers: { Authorization: `Bearer ${secret}` } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, enabled: false });
  }
});
it("rejects missing, malformed and incorrect credentials", async () => {
  for (const authorization of ["", "Basic records-only-secret", "Bearer wrong"]) {
    expect((await GET(new Request("https://example.test/api/cron/records-research", { headers: { authorization } }))).status).toBe(401);
  }
});
