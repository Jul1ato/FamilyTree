import { describe, it, expect, vi, beforeEach } from "vitest";

// Bio and location share the length ceilings the 0077 CHECK constraints
// enforce (280 / 80) — pinned here so the client-side error a user sees
// can never drift from what the database would refuse anyway, and so an
// oversized value never reaches the database at all.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let getUserResult: { data: { user: { id: string } | null } };
let updateResult: { error: { message: string } | null };
let lastUpdatePayload: unknown = null;
const fromSpy = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => getUserResult },
    from: (table: string) => {
      fromSpy(table);
      return {
        update: (row: unknown) => {
          lastUpdatePayload = row;
          return { eq: (_col: string, _val: string) => updateResult };
        },
      };
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  fromSpy.mockClear();
  lastUpdatePayload = null;
  getUserResult = { data: { user: { id: "user-1" } } };
  updateResult = { error: null };
});

describe("updateAboutMe", () => {
  it("trims and saves bio and location", async () => {
    const { updateAboutMe } = await import("@/app/account/actions");
    const result = await updateAboutMe("  Loves archives.  ", "  Rotterdam  ");
    expect(result).toEqual({ ok: true, bio: "Loves archives.", location: "Rotterdam" });
    expect(lastUpdatePayload).toMatchObject({
      bio: "Loves archives.",
      location: "Rotterdam",
    });
  });

  it("clears a field to null on empty input, same convention as the display name", async () => {
    const { updateAboutMe } = await import("@/app/account/actions");
    const result = await updateAboutMe("", "   ");
    expect(result).toEqual({ ok: true, bio: null, location: null });
  });

  it("rejects a bio over 280 characters without touching the database", async () => {
    const { updateAboutMe } = await import("@/app/account/actions");
    const result = await updateAboutMe("a".repeat(281), null);
    expect(result.ok).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("rejects a location over 80 characters without touching the database", async () => {
    const { updateAboutMe } = await import("@/app/account/actions");
    const result = await updateAboutMe(null, "a".repeat(81));
    expect(result.ok).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("refuses to run for a signed-out caller", async () => {
    getUserResult = { data: { user: null } };
    const { updateAboutMe } = await import("@/app/account/actions");
    const result = await updateAboutMe("Hi", null);
    expect(result).toEqual({ ok: false, message: "Not signed in." });
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
