import { beforeEach, expect, it, vi } from "vitest";
import PersonProfilePage from "@/app/t/[treeId]/persons/[personId]/page";
const mocks = vi.hoisted(() => ({
  member: { role: "viewer" } as { role: string } | null,
  session: { user: { id: "u1" } } as { user: { id: string } } | null,
  payload: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  redirect: () => { throw new Error("redirect"); },
}));
vi.mock("@/components/tree/PersonPage", () => ({ PersonPage: () => null }));
vi.mock("@/lib/tree/fetch", () => ({ fetchPersonPagePayload: mocks.payload }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({
  auth: { getSession: async () => ({ data: { session: mocks.session } }) },
  from: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: mocks.member }) };
    return query;
  },
}) }));
const params = Promise.resolve({ treeId: "t1", personId: "p1" });
beforeEach(() => {
  mocks.member = { role: "viewer" };
  mocks.session = { user: { id: "u1" } };
  mocks.payload.mockReset().mockResolvedValue({ persons: [{ id: "p1" }], relations: [] });
});
it("rejects non-members before reading the tree", async () => {
  mocks.member = null;
  await expect(PersonProfilePage({ params })).rejects.toThrow("not-found");
  expect(mocks.payload).not.toHaveBeenCalled();
});
it("rejects missing or inaccessible people", async () => {
  mocks.payload.mockResolvedValue({ persons: [], relations: [] });
  await expect(PersonProfilePage({ params })).rejects.toThrow("not-found");
});
it("keeps viewers read-only and excludes hidden people", async () => {
  const result = await PersonProfilePage({ params });
  expect(mocks.payload).toHaveBeenCalledWith(expect.anything(), "t1", "p1", false);
  expect(result.props.canEdit).toBe(false);
});
it("allows privacy managers to open their hidden people", async () => {
  mocks.member = { role: "admin" };
  const result = await PersonProfilePage({ params });
  expect(mocks.payload).toHaveBeenCalledWith(expect.anything(), "t1", "p1", true);
  expect(result.props.canManagePrivacy).toBe(true);
});

it("requires a session before loading private person data", async () => {
  mocks.session = null;
  await expect(PersonProfilePage({ params })).rejects.toThrow("redirect");
  expect(mocks.payload).not.toHaveBeenCalled();
});
