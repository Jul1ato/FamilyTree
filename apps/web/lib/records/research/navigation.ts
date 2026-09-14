export const RESEARCH_SECTIONS = ["discovery", "search", "evidence", "branch", "timeline", "notes", "history", "catalog"] as const;
export type ResearchSection = (typeof RESEARCH_SECTIONS)[number];
export type ResearchView = ResearchSection | "records";
export function researchView(value?: string): ResearchView {
  return value === "records" || RESEARCH_SECTIONS.includes(value as ResearchSection)
    ? value as ResearchView : "search";
}

/** Next observes native history updates without refetching the server page. */
export function navigateResearchView(view: ResearchView) {
  const url = new URL(window.location.href);
  url.searchParams.set("section", view);
  url.searchParams.delete("hintId");
  window.history.pushState(null, "", `${url.pathname}${url.search}`);
}
