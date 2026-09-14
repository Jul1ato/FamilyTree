// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en" }), useT: () => (key: string) => key }));
vi.mock("@/components/records/BranchDiscovery", () => ({ BranchDiscovery: () => <p>Branch tools</p> }));
vi.mock("@/components/records/RecordReviewPanel", () => ({ RecordReviewPanel: () => null }));
vi.mock("@/components/records/RecordScanUploader", () => ({ RecordScanUploader: () => <p>Document upload</p> }));
vi.mock("@/components/records/CollectionBrowser", () => ({ CollectionBrowser: () => <p>Archive collections</p> }));
import { ResearchWorkspace } from "@/components/records/ResearchWorkspace";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("keeps secondary tools inside a selected investigation and preserves unsaved notes across tabs", async () => {
  const investigation = { id: "one", title: "Find Jan's parents", status: "complete", updated_at: "2026-09-14", state: { notes: "Saved note", searches: [], messages: [], hits: [] } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("?id=") ? { investigation, evidence: [], drafts: [], jobs: [], steps: [], checks: [], watch: null } : { enabled: true, investigations: [investigation], persons: [] } })));
  render(<ResearchWorkspace treeId="tree" focus={null} />);
  fireEvent.click(await screen.findByRole("button", { name: /Find Jan's parents/ }));
  const nav = await screen.findByRole("navigation");
  expect(within(nav).getAllByRole("button").map(el => el.textContent)).toEqual(["Search", "Evidence", "Review changes"]);
  fireEvent.click(screen.getByRole("button", { name: "Browse collections" }));
  expect(screen.getByText("Archive collections")).toBeTruthy();
  fireEvent.click(within(nav).getByRole("button", { name: "Evidence" }));
  expect(screen.getByText("Document upload")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Timeline & places" }));
  expect(within(nav).getByRole("button", { name: "Evidence" }).getAttribute("aria-current")).toBe("page");
  const notes = screen.getByText("Research notes", { selector: "summary" }).parentElement!;
  fireEvent.click(within(notes).getByText("Research notes", { selector: "summary" }));
  const textarea = within(notes).getByRole("textbox") as HTMLTextAreaElement;
  expect(textarea.value).toBe("Saved note");
  fireEvent.change(textarea, { target: { value: "Unsaved note" } });
  fireEvent.click(within(nav).getByRole("button", { name: "Review changes" }));
  expect(textarea.value).toBe("Unsaved note");
  expect(screen.getByText("Activity", { selector: "summary" })).toBeTruthy();
});
it("opens discovery directly without an investigation or the research settings disclosure", () => {
  render(<ResearchWorkspace treeId="tree" focus={null} section="discovery" initialResearch={{ enabled: true, queueConfigured: true, investigations: [], persons: [] }} />);
  expect(screen.getByText("Branch tools")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  expect(screen.queryByText("Research settings")).toBeNull();
});
