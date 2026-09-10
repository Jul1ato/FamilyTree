import { expect, it } from "vitest";
import { researchJobFailure } from "../job-failure";
it("distinguishes a context failure from a spending limit", () => {
  expect(researchJobFailure("context_incomplete", "en")).toContain("full family context");
  expect(researchJobFailure("budget_reached", "en")).toContain("spending limit");
  expect(researchJobFailure("context_no_longer_visible", "en")).toContain("no longer available");
});
it("gives an actionable localized fallback without exposing internal provider errors", () => {
  expect(researchJobFailure("internal error details", "nl")).toContain("Probeer Onderzoeken met AI opnieuw");
  expect(researchJobFailure("internal error details", "en")).not.toContain("internal error details");
});
