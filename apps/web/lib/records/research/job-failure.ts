import { researchCopy } from "./copy";
export function researchJobFailure(code: string, locale: string): string {
  const t = researchCopy[locale === "nl" ? "nl" : "en"];
  if (code === "context_no_longer_visible" || code === "access_revoked") return t.stoppedVisibility;
  if (code === "context_incomplete" || code === "context_unavailable_or_too_large") return t.stoppedContext;
  if (code === "budget_reached") return t.stoppedBudget;
  return t.stoppedOther;
}
