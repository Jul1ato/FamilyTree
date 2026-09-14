import { expect, it } from "vitest";
import { groundedDecision } from "../actions";
import { emptyState, type Evidence } from "../contracts";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const evidence = { id, hit: { key: "source" }, claims: [{ id: "claim-1" }], plan: { persons: [{ ref: "person-1", candidates: [{ personId: other }] }], record: { transcript: "Original source text" } } } as unknown as Evidence;
const decision = { action: "finish", explanation: "Unverified lead", query: null, hitKey: null, evidenceId: null, translation: null, language: null, assessments: [] };
it("rejects empty assessments and ungrounded evidence identifiers", () => {
  const { schema } = groundedDecision(emptyState(), [evidence]);
  expect(schema.safeParse({ decision: { ...decision, action: "assess", evidenceId: id } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "translate", evidenceId: other, translation: "Translation", language: "en" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "translate", evidenceId: id, translation: "Translation", language: "en" } }).success).toBe(true);
  expect(schema.safeParse({ decision: { ...decision, action: "translate", evidenceId: id, translation: "Tłumaczenie", language: "pl" } }).success).toBe(true);
});
it("accepts only the actual source claims and candidates for a mention", () => {
  const { schema } = groundedDecision(emptyState(), [evidence]);
  const assessment = { mentionRef: "person-1", candidateId: other, status: "possible", evidenceIds: ["claim-1"], conflicts: [], explanation: "A name match is only a lead", alternatives: [], nextQuestion: "Check dates" };
  const parse = (change: object) => schema.safeParse({ decision: { ...decision, action: "assess", evidenceId: id, assessments: [{ ...assessment, ...change }] } }).success;
  expect(parse({})).toBe(true);
  expect(parse({ evidenceIds: [id] })).toBe(false);
  expect(parse({ evidenceIds: [] })).toBe(false);
  expect(parse({ candidateId: id })).toBe(false);
  expect(parse({ alternatives: [id] })).toBe(false);
  expect(parse({ mentionRef: "invented" })).toBe(false);
});
it("requires a search query and rejects unavailable actions", () => {
  const { schema } = groundedDecision(emptyState(), []);
  expect(schema.safeParse({ decision }).success).toBe(true);
  expect(schema.safeParse({ decision: { ...decision, action: "search" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "search", query: { text: "Jan" } } }).success).toBe(true);
  expect(schema.safeParse({ decision: { ...decision, action: "hydrate", hitKey: "invented" } }).success).toBe(false);
  expect(schema.safeParse({ decision: { ...decision, action: "read", evidenceId: id } }).success).toBe(false);
});
