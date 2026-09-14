import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), place: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mock.rpc, from: mock.from }) }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ photoUploadRateLimit: null, medicalDocUploadRateLimit: null }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/db/place-resolver", () => ({ resolvePlace: mock.place, resolveOrCreatePlace: mock.place }));
vi.mock("@/lib/collaboration/mutation", () => ({ explainedMutation: vi.fn() }));
import { updatePerson, type PersonEdits } from "@/app/t/[treeId]/tree/[personId]/actions";
const edits: PersonEdits = {
  name: "A relative", firstName: "A", middleName: "", surname: "relative", nickname: "",
  gender: "X", birthDateRaw: "", deathDateRaw: "", birthPlace: "", deathPlace: "",
  alive: null, notes: "", isPlaceholder: false,
};
beforeEach(() => { vi.clearAllMocks(); });
it.each([false, null])("refuses saves before any side effects when database write access is %s", async (data) => {
  mock.rpc.mockResolvedValue({ data, error: null });
  expect(await updatePerson("tree", "person", "2026-01-01", edits)).toMatchObject({ ok: false, error: "forbidden" });
  expect(mock.rpc).toHaveBeenCalledWith("can_write_tree", { t: "tree" });
  expect(mock.place).not.toHaveBeenCalled();
  expect(mock.from).not.toHaveBeenCalled();
});
it("fails closed when the permission lookup fails", async () => {
  mock.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
  expect(await updatePerson("tree", "person", "2026-01-01", edits)).toMatchObject({ ok: false, error: "forbidden" });
  expect(mock.place).not.toHaveBeenCalled();
});
