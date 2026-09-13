import { describe, it, expect } from "vitest";
import {
  usageCost,
  attemptReservation,
  settlement,
  formatResearchCost,
} from "../cost";
import {
  RunBudget,
  ScopeOverride,
  buildResearchScope,
  assertResearchCoverage,
  languageInstruction,
} from "../scope";
import { SearchQuery } from "../contracts";
import type { TreePerson } from "@/lib/tree/types";
const person = {
  id: "antoni",
  name: "Antoni Nowakowski",
  birth: "1927-02-13",
  death: "2007-12-25",
  birthPlace: null,
  deathPlace: null,
  notes:
    "Geboorte- en overlijdensdatum overgenomen van de grafsteen: Cmentarz Komunalny Kołobrzeg, gedeeld graf.",
  alive: false,
} as TreePerson;
describe("cost accounting", () => {
  it("prices actual tokens to five cents independently of a 41 cent reservation", () => {
    expect(
      usageCost("gpt-5.1-2025-11-13", {
        input: 40000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      }),
    ).toBe(50000000);
    expect(formatResearchCost(50000000)).toBe("$0.05");
  });
  it("subtracts OpenAI cached input without double counting", () => {
    expect(
      usageCost("gpt-5.1-2025-11-13", {
        input: 1000,
        output: 10,
        cacheRead: 800,
        cacheWrite: 0,
      }),
    ).toBe(450000);
  });
  it("prices Anthropic cache tokens separately", () => {
    expect(
      usageCost("claude-sonnet-5", {
        input: 100,
        output: 10,
        cacheRead: 800,
        cacheWrite: 10,
      }),
    ).toBe(485000);
  });
  it("keeps missing usage and timeouts unresolved", () => {
    expect(
      settlement("claude-sonnet-5", null, new Error("timeout")).cost,
    ).toBeNull();
    expect(
      settlement("claude-sonnet-5", {
        provider: "anthropic",
        refusal: true,
        text: "",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }).cost,
    ).toBeNull();
  });
  it("releases explicit rejection and bills refusals with usage", () => {
    expect(settlement("claude-sonnet-5", null, { status: 403 }).cost).toBe(0);
    expect(
      settlement("claude-sonnet-5", {
        provider: "anthropic",
        refusal: true,
        text: "",
        usageKnown: true,
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
      }),
    ).toEqual({ cost: 70000, outcome: "refused" });
  });
  it("bounds only the chosen provider", () => {
    const req = {
      system: "read",
      messages: [{ role: "user" as const, content: "test" }],
      maxTokens: 100,
    };
    expect(attemptReservation(req, "claude-sonnet-5")).toBeGreaterThan(
      attemptReservation(req, "gpt-5.1-2025-11-13"),
    );
    expect(() => attemptReservation(req, "unknown")).toThrow("unpriced_model");
  });
});
describe("research scope", () => {
  it("uses Antoni's Dutch notes as a Polish burial lead, not birthplace", () => {
    const scope = buildResearchScope(person, "Find birth", ["openarch"]);
    expect(scope.countries).toEqual(["PL"]);
    expect(scope.leads[0].kind).toBe("burial_lead");
    expect(scope.automated).toEqual([]);
    expect(scope.manual).toHaveLength(2);
    expect(() =>
      assertResearchCoverage(
        SearchQuery.parse({ text: person.name, provider: "openarch" }),
        scope,
      ),
    ).toThrow("source_coverage_unavailable");
    expect(languageInstruction("en")).toContain("in English");
  });
  it("does not infer geography from a Polish surname", () => {
    expect(
      buildResearchScope({ ...person, notes: null }, "Find birth", ["openarch"])
        .countries,
    ).toEqual([]);
  });
  it("preserves conflicting places and migration", () => {
    const scope = buildResearchScope(
      {
        ...person,
        birthPlace: "Warszawa, Polska",
        deathPlace: "Amsterdam, Nederland",
      },
      "Find birth",
      ["openarch"],
    );
    expect(scope.countries).toEqual(["PL", "NL"]);
    expect(scope.leads.map((l) => l.kind)).toContain("death");
    expect(() =>
      assertResearchCoverage(
        SearchQuery.parse({
          text: "Antoni",
          provider: "openarch",
          country: "PL",
        }),
        scope,
      ),
    ).toThrow();
  });
  it("honors explicit country and date override", () => {
    const scope = buildResearchScope(
      person,
      "Find marriage",
      ["openarch"],
      ScopeOverride.parse({ country: "NL", yearFrom: 1950, yearTo: 1960 }),
    );
    expect(scope.countries).toEqual(["NL"]);
    expect(scope.yearFrom).toBe(1950);
    expect(() =>
      assertResearchCoverage(
        SearchQuery.parse({
          text: "Antoni",
          provider: "openarch",
          country: "NL",
        }),
        scope,
      ),
    ).not.toThrow();
  });
  it("validates budgets and date range", () => {
    for (const n of [10, 50, 300, 1000])
      expect(RunBudget.safeParse(n).success).toBe(true);
    for (const n of [9, 1001, 50.1, NaN])
      expect(RunBudget.safeParse(n).success).toBe(false);
    expect(
      ScopeOverride.safeParse({ yearFrom: 1950, yearTo: 1800 }).success,
    ).toBe(false);
  });
});

it("retries transient archive reads once but not invalid queries", async () => {
  const { retryArchiveRead } = await import("../retry");
  let calls = 0;
  expect(
    await retryArchiveRead(async () => {
      if (++calls === 1) throw new Error("archive_unavailable");
      return "ok";
    }),
  ).toBe("ok");
  expect(calls).toBe(2);
  calls = 0;
  await expect(
    retryArchiveRead(async () => {
      calls++;
      throw new Error("invalid_query");
    }),
  ).rejects.toThrow("invalid_query");
  expect(calls).toBe(1);
});
