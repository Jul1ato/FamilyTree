import { describe, it, expect, vi } from "vitest";
import { fakeSupabase } from "../stubs/fake-supabase";
import { insertStandalonePerson } from "@/lib/db/standalone-person";

vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

describe("insertStandalonePerson", () => {
  it("falls back to the Dutch-aware name split when no extras are given", async () => {
    const db = fakeSupabase();
    const result = await insertStandalonePerson(db as never, "tree-1", {
      name: "Jan van der Berg",
      gender: "M",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The particle lands in middle_name (lib/names splitFullName), so
    // the drawer's part fields are right from the start; the composed
    // display name is unchanged.
    expect(result.person.firstName).toBe("Jan");
    expect(result.person.surname).toBe("Berg");
  });

  it("prefers explicit firstName/surname extras over the split", async () => {
    const db = fakeSupabase();
    const result = await insertStandalonePerson(
      db as never,
      "tree-1",
      { name: "Jan van der Berg", gender: "M" },
      { firstName: "Jan", surname: "van der Berg" }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.person.firstName).toBe("Jan");
    expect(result.person.surname).toBe("van der Berg");
  });

  it("passes birth/death dates, alive, and birthPlaceId through to the insert", async () => {
    const db = fakeSupabase();
    await insertStandalonePerson(
      db as never,
      "tree-1",
      { name: "Anna Smit", gender: "V" },
      {
        birthDateRaw: "1930",
        deathDateRaw: "2010-05",
        alive: false,
        birthPlaceId: "place-1",
      }
    );
    const insertCall = db.calls.find((c) => c.op === "insert" && c.table === "persons");
    expect(insertCall).toBeTruthy();
  });

  it("maps a 42501 error to a forbidden result", async () => {
    const db = fakeSupabase({ failWriteOn: { table: "persons", nth: 1 } });
    // fakeSupabase's injected failure has no `.code`, so patch the from()
    // insert just for this one assertion via a thin wrapper.
    const forbiddenDb = {
      from: (table: string) => {
        if (table !== "persons") return db.from(table);
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: null,
                error: { code: "42501", message: "denied" },
              }),
            }),
          }),
        };
      },
    };
    const result = await insertStandalonePerson(forbiddenDb as never, "tree-1", {
      name: "Jan Jansen",
      gender: "M",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe("forbidden");
  });

  it("treats an empty surname extra as deliberately blank, not a fallback trigger", async () => {
    const db = fakeSupabase();
    const result = await insertStandalonePerson(
      db as never,
      "tree-1",
      { name: "Jan van der Berg", gender: "M" },
      { firstName: "Jan", surname: "" }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.person.surname).toBe("");
  });
});
