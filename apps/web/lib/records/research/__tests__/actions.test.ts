import { expect, it } from "vitest";
import { groundedDecision } from "../actions";
import { emptyState, type Evidence } from "../contracts";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const evidence = { id, hit: { key: "source" }, plan: { persons: [{ candidates: [{ personId: other }] }], record: { transcript: "Original source text" } } } as unknown as Evidence;
const decision = { action: "finish", explanation: "Unverified lead", query: null, hitKey: null, evidenceId: null, translation: null, language: null, assessments: [] };
it("rejects empty assessments and ungrounded evidence identifiers", () => {
  const { schema } = groundedDecision(emptyState(), [evidence]);
  expect(schema.safeParse({ decision: { ...decision, action: "assess", evidenceId: id } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "translate", evidenceId: other, translation: "Translation", language: "en" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "translate", evidenceId: id, translation: "Translation", language: "en" } }).success).toBe(true);
});
it("requires a search query and rejects unavailable actions", () => {
  const { schema } = groundedDecision(emptyState(), []);
  expect(schema.safeParse({ decision }).success).toBe(true);
  expect(schema.safeParse({ decision: { ...decision, action: "search" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "search", query: { text: "Jan" } } }).success).toBe(true);
  expect(schema.safeParse({ decision: { ...decision, action: "hydrate", hitKey: "invented" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "read", evidenceId: id } }).success).toBe(false);
});
