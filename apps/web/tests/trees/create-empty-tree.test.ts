import { describe, it, expect, vi, beforeEach } from "vitest";

// createEmptyTree used to land on /t/{id}, a URL that 404'd on an empty
// tree (no default focus person yet). It now lands on /start, which owns
// that zero-people state — this pins the redirect target so a future
// change can't silently regress back to the dead-end URL.

const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});

vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

let getUserResult: { data: { user: { id: string } | null } };
let insertResult: { data: { id: string } | null; error: { message: string } | null };

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => getUserResult },
    from: (_table: string) => ({
      insert: (_row: unknown) => ({
        select: (_cols: string) => ({
          single: async () => insertResult,
        }),
      }),
    }),
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  getUserResult = { data: { user: { id: "user-1" } } };
  insertResult = { data: { id: "tree-1" }, error: null };
});

function fdFor(name: string): FormData {
  const fd = new FormData();
  fd.set("name", name);
  return fd;
}

describe("createEmptyTree", () => {
  it("redirects to /t/{id}/start on success, not the bare tree URL", async () => {
    const { createEmptyTree } = await import("@/app/trees/actions");
    await expect(createEmptyTree(fdFor("De Groot family"))).rejects.toThrow(
      "REDIRECT:/t/tree-1/start"
    );
  });

  it("redirects back to /trees/new with the error and the typed name preserved", async () => {
    insertResult = { data: null, error: { message: "boom" } };
    const { createEmptyTree } = await import("@/app/trees/actions");
    await expect(createEmptyTree(fdFor("De Groot family"))).rejects.toThrow(/REDIRECT:\/trees\/new\?/);
    const url = redirectMock.mock.calls[0][0] as string;
    expect(url).toContain("error=boom");
    expect(url).toContain(`name=${encodeURIComponent("De Groot family")}`);
  });

  it("refuses an empty name before ever touching the database", async () => {
    const { createEmptyTree } = await import("@/app/trees/actions");
    await expect(createEmptyTree(fdFor(""))).rejects.toThrow(/REDIRECT:\/trees\/new\?error=/);
  });
});
