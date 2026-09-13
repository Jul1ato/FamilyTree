import { beforeEach, expect, it, vi } from "vitest";
import { emptyState, type Investigation } from "../contracts";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({ rpc }) }));
import { checkpoint } from "../service";
beforeEach(() => vi.clearAllMocks());
it.each(["40001", "PT409"])("returns a conflict without retrying a %s checkpoint", async code => {
  rpc.mockResolvedValue({ error: { code, message: "stale_investigation" } });
  await expect(checkpoint({ id: "case", revision: 2 } as Investigation, emptyState(), "note", {}))
    .rejects.toMatchObject({ message: "stale_investigation", status: 409 });
  expect(rpc).toHaveBeenCalledOnce();
});
it("keeps database failures distinct from revision conflicts", async () => {
  rpc.mockResolvedValue({ error: { code: "08006", message: "connection lost" } });
  await expect(checkpoint({ id: "case", revision: 2 } as Investigation, emptyState(), "note", {}))
    .rejects.toMatchObject({ message: "checkpoint_failed", status: 503 });
  expect(rpc).toHaveBeenCalledOnce();
});
