// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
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
        return Response.json({ ok: true, enabled: true, branches: [row] });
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
