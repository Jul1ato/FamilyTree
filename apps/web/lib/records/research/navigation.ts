export const RESEARCH_SECTIONS = ["search", "evidence", "branch", "timeline", "notes", "history", "catalog"] as const;
export type ResearchSection = (typeof RESEARCH_SECTIONS)[number];
export type ResearchView = ResearchSection | "records";
export function researchView(value?: string): ResearchView {
  return value === "records" || RESEARCH_SECTIONS.includes(value as ResearchSection)
    ? value as ResearchView : "search";
}
