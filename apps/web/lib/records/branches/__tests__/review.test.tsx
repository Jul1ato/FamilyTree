// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { BranchDiscovery } from "@/components/records/BranchDiscovery";
import { LocaleProvider } from "@/lib/i18n/context";
import { selected, anchor } from "./fixtures";
import { emptyBranchSelections, type BranchRow } from "../contracts";
let row: BranchRow;
let calls: Array<Record<string, unknown>>;
let failSave = false;
beforeEach(() => {
  const { p } = selected();
  calls = [];
  failSave = false;
  row = {
    id: "dddddddd-0000-4000-8000-000000000001",
    investigation_id: "bbbbbbbb-0000-4000-8000-000000000001",
    version: 1,
    status: "review",
    proposal: p,
    selections: emptyBranchSelections(p),
    result: null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (url.includes("/discovery"))
        return Response.json({ ok: true, enabled: false });
      if (!body)
        return Response.json({ ok: true, enabled: true, branches: [row], settings:{enabled:false,queueConfigured:true} });
      calls.push(body);
      if (body.action === "save") {
        if (failSave)
          return Response.json(
            { error: "branch_changed_refresh" },
            { status: 409 },
          );
        expect(body.version).toBe(row.version);
        row = { ...row, version: row.version + 1, selections: body.selections };
        return Response.json({ ok: true, branch: row });
      }
      if (body.action === "undo") {
        if (body.commit) {
          row = { ...row, status: "partially_undone" };
          return Response.json({
            ok: true,
            result: { undone: true, partial: true, conflicts: [] },
          });
        }
        return Response.json({
          ok: true,
          result: {
            undone: false,
            conflicts: [{ table: "persons", reason: "later_dependency" }],
            preservedTables: ["persons"],
            reversibleRows: 2,
          },
        });
      }
      return Response.json({ ok: true });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function mount() {
  return render(
    <LocaleProvider initialLocale="en">
      <BranchDiscovery
        treeId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        investigationId={row.investigation_id}
      />
    </LocaleProvider>,
  );
}
it("reuses mounted discovery data for thirty seconds without replaying reads or writes", async () => {
  const now = vi.spyOn(Date,"now").mockReturnValue(100_000);
  const content = (active:boolean) => <LocaleProvider initialLocale="en"><BranchDiscovery treeId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" investigationId={null} active={active} /></LocaleProvider>;
  const {rerender} = render(content(true));
  await screen.findByRole("switch",{name:"Automatic research"});
  expect(fetch).toHaveBeenCalledTimes(1);
  rerender(content(false));now.mockReturnValue(101_000);
  await act(async()=>{rerender(content(true));});
  expect(screen.getByRole("switch",{name:"Automatic research"})).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);
});
it("keeps failed local choices when expired browsing discovers a newer review", async () => {
  const now = vi.spyOn(Date,"now").mockReturnValue(100_000);
  const content = (active:boolean) => <LocaleProvider initialLocale="en"><BranchDiscovery treeId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" investigationId={null} active={active} /></LocaleProvider>;
  const {rerender} = render(content(true));
  await screen.findByRole("heading",{name:"Family of Jan Example"});
  failSave = true;
  fireEvent.change(screen.getAllByRole("combobox",{name:"Identity"})[0],{target:{value:anchor}});
  await waitFor(()=>expect(calls.some(call=>call.action==='save')).toBe(true));
  await screen.findByRole('button',{name:'Retry saving my choices'});
  rerender(content(false));
  row={...row,version:2};now.mockReturnValue(131_000);
  rerender(content(true));
  expect(screen.getByRole("heading",{name:"Family of Jan Example"})).toBeTruthy();
  await screen.findByRole("alert");
  expect((screen.getAllByRole("combobox",{name:"Identity"})[0] as HTMLSelectElement).value).toBe(anchor);
  expect(calls.filter(call=>call.action==='save')).toHaveLength(1);
  expect(calls.some(call=>call.action==='approve')).toBe(false);
});
it("aborts abandoned discovery reads", async () => {
  const signals:AbortSignal[]=[];
  vi.stubGlobal('fetch',vi.fn((_url:string,init:RequestInit)=>{signals.push(init.signal as AbortSignal);return new Promise(()=>{});}));
  const {unmount}=mount();
  await waitFor(()=>expect(signals).toHaveLength(1));
  unmount();expect(signals.every(signal=>signal.aborted)).toBe(true);
});
it("saves sequential versions and clears dependent selections when an identity changes", async () => {
  mount();
  await screen.findByRole("heading", { name: "Family of Jan Example" });
  const identity = screen.getAllByRole("combobox", {
    name: "Identity",
  });
  fireEvent.change(identity[0], { target: { value: anchor } });
  fireEvent.change(identity[1], { target: { value: "create" } });
  const relations = screen.getAllByRole("checkbox", {
    name: "Jan Example → parent → Maria Example",
  });
  fireEvent.click(relations[0]);
  fireEvent.change(identity[1], { target: { value: "skip" } });
  await waitFor(() =>
    expect(calls.filter((c) => c.action === "save")).toHaveLength(4),
  );
  expect(row.selections.relations).toEqual([]);
  expect((relations[0] as HTMLInputElement).disabled).toBe(true);
});
it("blocks approval after an autosave conflict", async () => {
  failSave = true;
  mount();
  await screen.findByRole("heading", { name: "Family of Jan Example" });
  fireEvent.change(screen.getAllByRole("combobox", { name: "Identity" })[0], {
    target: { value: anchor },
  });
  await screen.findByText(
    "The tree, evidence or saved review changed. Reload before continuing.",
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Add selected branch",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(calls.some((c) => c.action === "approve")).toBe(false);
});
it("requires a second action to preserve conflicts and commit a partial reversal", async () => {
  row.status = "approved";
  mount();
  await screen.findByRole("button", { name: "Undo discovery" });
  fireEvent.click(screen.getByRole("button", { name: "Undo discovery" }));
  await screen.findByRole("button", { name: "Undo only safe changes" });
  expect(calls[0]).toMatchObject({
    action: "undo",
    commit: false,
    preserve: false,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Undo only safe changes" }),
  );
  await screen.findByText(
    "Safe changes reversed; later edits and dependent records retained.",
  );
  expect(calls[1]).toMatchObject({
    action: "undo",
    commit: true,
    preserve: true,
  });
});
it("keeps selections after conflict and saves the latest revision only on explicit retry", async () => {
  failSave = true;
  mount();
  await screen.findByRole("heading", { name: "Family of Jan Example" });
  row = { ...row, version: 3 };
  const input = screen.getAllByRole("combobox", { name: "Identity" })[0];
  fireEvent.change(input, { target: { value: anchor } });
  const retry = await screen.findByRole("button", {
    name: "Retry saving my choices",
  });
  expect((input as HTMLSelectElement).value).toBe(anchor);
  expect(calls).toHaveLength(1);
  failSave = false;
  fireEvent.click(retry);
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]).toMatchObject({ action: "save", version: 3 });
  expect(calls.some((c) => c.action === "approve")).toBe(false);
  await screen.findByText("Review saved");
});

it("persists automatic discovery and keeps the switch off after a rejected save", async () => {
  let reject = true;
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({ enabled: true });
      return reject
        ? Response.json({ error: "owner_or_admin_required" }, { status: 403 })
        : Response.json({ ok: true });
    }
    return Response.json({ enabled: !_url.endsWith("discovery"), branches: [], queueConfigured: true });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<LocaleProvider initialLocale="en"><BranchDiscovery treeId="tree" investigationId={null} /></LocaleProvider>);
  const control = await screen.findByRole("switch", { name: "Automatic research" });
  expect(control.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(control);
  await screen.findByText("Only an owner or administrator can enable discovery for this tree.");
  expect(control.getAttribute("aria-checked")).toBe("false");
  reject = false;
  fireEvent.click(control);
  await waitFor(() => expect(control.getAttribute("aria-checked")).toBe("true"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("No branches to review yet")).toBeTruthy();
});

it("prevents enabling discovery when automatic research is unavailable", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({
    enabled: !url.endsWith("discovery"), branches: [], queueConfigured: false,
  })));
  render(<LocaleProvider initialLocale="en"><BranchDiscovery treeId="tree" investigationId={null} /></LocaleProvider>);
  const control = await screen.findByRole("switch", { name: "Automatic research" });
  expect((control as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Automatic research is currently unavailable.")).toBeTruthy();
});
