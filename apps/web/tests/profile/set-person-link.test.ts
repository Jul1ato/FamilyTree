import { describe, it, expect, vi, beforeEach } from "vitest";

// setPersonLink is a thin shell around the set_my_person_link RPC (0077):
// its only job is turning that RPC's Postgres error codes into the three
// outcomes the picker UI actually branches on. The validation itself
// (membership, person-belongs-to-tree, one-claim-per-person) lives in the
// database and isn't re-asserted here.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";

let getUserResult: { data: { user: { id: string } | null } };
let rpcResult: { error: { code?: string; message?: string } | null };
const rpcSpy = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => getUserResult },
    rpc: (fn: string, args: unknown) => {
      rpcSpy(fn, args);
      return rpcResult;
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  rpcSpy.mockClear();
  getUserResult = { data: { user: { id: "user-1" } } };
  rpcResult = { error: null };
});

describe("setPersonLink", () => {
  it("links a person, passing the tree and person id through to the RPC", async () => {
    const { setPersonLink } = await import("@/app/t/[treeId]/members/[userId]/actions");
    const result = await setPersonLink(TREE, PERSON);
    expect(result).toEqual({ ok: true });
    expect(rpcSpy).toHaveBeenCalledWith("set_my_person_link", {
      p_tree_id: TREE,
      p_person_id: PERSON,
    });
  });

  it("unlinks by passing null through", async () => {
    const { setPersonLink } = await import("@/app/t/[treeId]/members/[userId]/actions");
    await setPersonLink(TREE, null);
    expect(rpcSpy).toHaveBeenCalledWith("set_my_person_link", {
      p_tree_id: TREE,
      p_person_id: null,
    });
  });

  it("maps a duplicate-claim (23505) to the 'taken' error", async () => {
    rpcResult = { error: { code: "23505" } };
    const { setPersonLink } = await import("@/app/t/[treeId]/members/[userId]/actions");
    const result = await setPersonLink(TREE, PERSON);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe("taken");
  });

  it("maps a wrong-tree person (22023) to the 'invalid' error", async () => {
    rpcResult = { error: { code: "22023" } };
    const { setPersonLink } = await import("@/app/t/[treeId]/members/[userId]/actions");
    const result = await setPersonLink(TREE, PERSON);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe("invalid");
  });

  it("refuses to run for a signed-out caller", async () => {
    getUserResult = { data: { user: null } };
    const { setPersonLink } = await import("@/app/t/[treeId]/members/[userId]/actions");
    const result = await setPersonLink(TREE, PERSON);
    expect(result.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();
  });
});
