import { beforeEach, expect, it, vi } from "vitest";
const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("@/lib/ai/complete", () => ({ complete }));
import { budgetedResearchCompletion, researchCallReservation } from "../model";
const request = { system: "Read evidence", messages: [{ role: "user" as const, content: "A source" }], maxTokens: 3200 };
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("RECORDS_MODEL_CALL_CEILING_CENTS", "30"); });
it("reserves before a call and pins every billable attempt", async () => {
  const reserve = vi.fn(async () => { expect(complete).not.toHaveBeenCalled(); });
  await budgetedResearchCompletion(request, "test", reserve);
  expect(reserve).toHaveBeenCalledWith(researchCallReservation(request));
  expect(complete).toHaveBeenCalledWith(expect.objectContaining({
    model: "claude-sonnet-5", openaiModel: "gpt-5.1-2025-11-13",
    serverFallback: false, strictSchema: true, cacheSystem: false, maxRetries: 0, timeoutMs: 35000,
  }), "test", undefined);
});
it("does not call a provider after a failed reservation", async () => {
  await expect(budgetedResearchCompletion(request, "test", async () => { throw new Error("budget_reached"); })).rejects.toThrow("budget_reached");
  expect(complete).not.toHaveBeenCalled();
});
it("counts Unicode bytes and schema, not just prompt characters", () => {
  const ascii = { ...request, messages: [{ role: "user" as const, content: "a".repeat(10000) }] };
  const unicode = { ...request, messages: [{ role: "user" as const, content: "漢".repeat(10000) }] };
  expect(researchCallReservation(unicode)).toBeGreaterThan(researchCallReservation(ascii));
  expect(researchCallReservation({ ...ascii, jsonSchema: { description: "x".repeat(10000) } })).toBeGreaterThan(researchCallReservation(ascii));
});
it("rejects unbounded input and an insufficient operator ceiling before reserving", async () => {
  const reserve = vi.fn();
  await expect(budgetedResearchCompletion({ ...request, system: "x".repeat(64000) }, "test", reserve)).rejects.toThrow("context_budget_reached");
  vi.stubEnv("RECORDS_MODEL_CALL_CEILING_CENTS", "1");
  await expect(budgetedResearchCompletion(request, "test", reserve)).rejects.toThrow("model_cost_ceiling_exceeded");
  expect(reserve).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled();
});

 it("exports every archive sort restriction to the model schema", async () => {
  const { z } = await import("zod");
  const { SearchQuery } = await import("../contracts");
  const schema = z.toJSONSchema(SearchQuery);
  const sort = (schema.properties as Record<string, { enum: number[] }>).sort;
  expect(sort.enum).toEqual([-6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6]);
  expect(SearchQuery.safeParse({ text: "Jan", sort: 0 }).success).toBe(false);
 });
