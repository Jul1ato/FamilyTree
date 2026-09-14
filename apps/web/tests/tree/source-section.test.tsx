// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { attach, prepare, saveResearch } = vi.hoisted(() => ({ attach: vi.fn(), prepare: vi.fn(), saveResearch: vi.fn() }));
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/app/t/[treeId]/records/source-actions", () => ({ attachPersonSource: attach, prepareSourceUpload: prepare, savePersonResearch: saveResearch }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: vi.fn() }));
import { SourceSection } from "@/components/tree/SourceSection";
const props = { treeId: "cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa", personId: "cccccccc-0000-4000-8000-000000000001", editing: true, personVersion: "1", onSaved: vi.fn() };
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sources: [] }) })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("renders the source title as an accessible link and shows the precise locator", async () => {
  vi.mocked(fetch).mockResolvedValue({ok:true,json:async()=>({sources:[{note:"pp. 8–9: conflicting birth dates",source:{id:"one",title:"Ruben’s assignment",citation:"Ruben, undated",url:"https://app.stamboom.xyz/api/record-scans/tree/ruben.pdf"}}]})} as Response);
  render(<SourceSection {...props} />);
  expect((await screen.findByRole("link",{name:"Ruben’s assignment"})).getAttribute("href")).toContain("/api/record-scans/");
  expect(screen.getByText("pp. 8–9: conflicting birth dates")).toBeTruthy();
});
it("retains one operation ID on retry and saves the citation and explanation together", async () => {
  attach.mockResolvedValueOnce({ok:false,message:"Temporary failure"}).mockResolvedValueOnce({ok:true,discussionId:"discussion",person:{notes:"Existing notes\nSource: https://example.com/record",updatedAt:"2"}});
  render(<SourceSection {...props} />);
  fireEvent.click(await screen.findByRole("button",{name:"Add source"}));
  for (const [label,value] of [["Source title","Family assignment"],["Author, date and archive or provenance","Ruben, undated"],["Page, record number or location","pp. 8-9"],["What does this source support? What remains uncertain?","Admission documented; birth date uncertain."],["Or a permanent source link","https://example.com/record"]])
    fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fireEvent.submit(screen.getByRole("button",{name:"Save source and explanation"}).closest("form")!);
  await screen.findByText("Temporary failure");
  fireEvent.submit(screen.getByRole("button",{name:"Save source and explanation"}).closest("form")!);
  await waitFor(()=>expect(props.onSaved).toHaveBeenCalledOnce());
  expect(attach.mock.calls[0][0].operationId).toBe(attach.mock.calls[1][0].operationId);
  expect(attach.mock.calls[1][0]).toMatchObject({locator:"pp. 8-9",assessment:"research",explanation:"Admission documented; birth date uncertain.",url:"https://example.com/record"});
  expect(screen.getByRole("link",{name:"View explanation"}).getAttribute("href")).toContain("/discussions/discussion");
});
it("does not turn an unsafe stored source URL into a link", async () => {
  vi.mocked(fetch).mockResolvedValue({ok:true,json:async()=>({sources:[{note:"",source:{id:"bad",title:"Old source",citation:"",url:"javascript:alert(1)"}}]})} as Response);
  render(<SourceSection {...props} />);
  await screen.findByText("Old source");
  expect(screen.queryByRole("link")).toBeNull();
});

it("shows research separately even without linked sources and requires a reason to edit it", async () => {
  vi.mocked(fetch).mockResolvedValue({ok:true,json:async()=>({sources:[],researchNotes:"Two dates disagree.",updatedAt:"2026-09-14T12:00:00Z"})} as Response);
  saveResearch.mockResolvedValue({ok:true,discussionId:"research-history",person:{notes:"Her family story.",updatedAt:"next"}});
  render(<SourceSection {...props}/>);
  await screen.findByText("Two dates disagree.");
  fireEvent.click(screen.getByRole("button",{name:"Edit research"}));
  fireEvent.change(screen.getByLabelText("Research notes"),{target:{value:"Birth register still needed."}});
  fireEvent.change(screen.getByLabelText("What changed and why?"),{target:{value:"Clarified the open question."}});
  fireEvent.submit(screen.getByRole("button",{name:"Save research and explanation"}).closest("form")!);
  await waitFor(()=>expect(saveResearch).toHaveBeenCalledWith(expect.objectContaining({notes:"Birth register still needed.",explanation:"Clarified the open question.",expectedUpdatedAt:"2026-09-14T12:00:00Z"})));
  await screen.findByText("Research and explanation saved.");
  expect(props.onSaved).toHaveBeenCalledWith({notes:"Her family story.",updatedAt:"next"});
});
it("keeps the research edit's original version when background data refreshes", async () => {
  vi.mocked(fetch).mockResolvedValue({ok:true,json:async()=>({sources:[],researchNotes:"Original research",updatedAt:"2026-09-14T12:00:00Z"})} as Response);
  saveResearch.mockResolvedValue({ok:false,message:"This person changed."});
  const view=render(<SourceSection {...props}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Edit research"}));
  fireEvent.change(screen.getByLabelText("Research notes"),{target:{value:"My draft"}});
  vi.mocked(fetch).mockResolvedValue({ok:true,json:async()=>({sources:[],researchNotes:"Someone else’s evidence",updatedAt:"2026-09-14T13:00:00Z"})} as Response);
  view.rerender(<SourceSection {...props} personVersion="2"/>);
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByLabelText("What changed and why?"),{target:{value:"My reason"}});
  fireEvent.submit(screen.getByRole("button",{name:"Save research and explanation"}).closest("form")!);
  await screen.findByText("This person changed.");
  expect(saveResearch.mock.calls[0][0].expectedUpdatedAt).toBe("2026-09-14T12:00:00Z");
  expect((screen.getByLabelText("Research notes") as HTMLTextAreaElement).value).toBe("My draft");
});
