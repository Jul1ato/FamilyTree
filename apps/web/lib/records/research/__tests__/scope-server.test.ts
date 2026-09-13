import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePerson } from "@/lib/tree/types";
import { personResearchScope } from "../scope-server";
it("fetches omitted notes with visibility filters and includes dated events", async () => {
  const calls: Array<[string, unknown]> = [];
  const db = {
    from: (table: string) => {
      const result = {
        data:
          table === "persons"
            ? { notes: "Cmentarz Komunalny Kołobrzeg" }
            : [
                {
                  kind: "residence",
                  event_date: "1950",
                  place_text: "Warszawa",
                  info: "",
                  place: null,
                },
              ],
        error: null,
      };
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          calls.push([key, value]);
          return query;
        },
        order: () => query,
        limit: async () => result,
        maybeSingle: async () => result,
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const scope = await personResearchScope(
    db,
    {
      id: "a",
      name: "Antoni",
      notes: null,
      birthPlace: null,
      deathPlace: null,
    } as TreePerson,
    "Find records",
    ["openarch"],
  );
  expect(scope.countries).toEqual(["PL"]);
  expect(scope.leads.map((l) => l.kind)).toEqual(["residence", "burial_lead"]);
  expect(calls).toContainEqual(["alive", false]);
  expect(calls).toContainEqual(["hidden", false]);
});
it("fails closed if the selected person becomes unavailable", async () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
  };
  await expect(
    personResearchScope(
      { from: () => query } as unknown as SupabaseClient,
      { id: "a" } as TreePerson,
      "Find",
      [],
    ),
  ).rejects.toThrow("context_no_longer_visible");
});
