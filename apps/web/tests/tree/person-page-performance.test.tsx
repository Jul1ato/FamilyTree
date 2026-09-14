// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PersonPage } from "@/components/tree/PersonPage";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
vi.mock("@/components/tree/PersonPageShare", () => ({ PersonPageShare: () => null }));
vi.mock("@/components/tree/PersonDrawer", () => ({ PersonDrawer: (props: { person: TreePerson|null; allPersons: TreePerson[]; onPrepareEdit: () => Promise<boolean> }) => <>
  <h1>{props.person?.name}</h1><span data-testid="count">{props.allPersons.length}</span><button onClick={() => void props.onPrepareEdit()}>Edit</button>
</> }));
const person = { id: "p1", name: "Selected", updatedAt: "v1", notes: "Details" } as TreePerson;
const initialPayload: TreePayload = { persons: [person], relations: [] };
function open() { return render(<PersonPage treeId="t1" personId="p1" initialPayload={initialPayload} canManagePrivacy canEdit />); }
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("keeps profile browsing bounded and loads the complete current graph only on Edit", async () => {
  const fetcher=vi.fn().mockResolvedValue({ ok:true, status:200, json:async()=>({payload:{persons:[{...person,notes:null},{...person,id:"p2"}],relations:[]}}) });
  vi.stubGlobal("fetch",fetcher);open();expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Edit"));
  await waitFor(()=>expect(screen.getByTestId("count").textContent).toBe("2"));
  expect(fetcher).toHaveBeenCalledWith("/api/trees/t1/payload?includeHidden=1",expect.objectContaining({cache:"no-store",signal:expect.any(AbortSignal)}));
});
it("retains the profile and offers another Edit attempt after a network failure", async () => {
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("offline")));open();fireEvent.click(screen.getByText("Edit"));
  await waitFor(()=>expect(screen.getByRole("alert").textContent).toBe("personEditContextFailed"));
  expect(screen.getByRole("heading").textContent).toBe("Selected");
});
it("clears the profile immediately when access is revoked", async () => {
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:false,status:403}));open();fireEvent.click(screen.getByText("Edit"));
  await waitFor(()=>expect(screen.getByTestId("count").textContent).toBe("0"));
  expect(screen.getByRole("heading").textContent).toBe("");
});
it("aborts an abandoned edit-context load", () => {
  const fetcher=vi.fn().mockImplementation(()=>new Promise(()=>{}));vi.stubGlobal("fetch",fetcher);const {unmount}=open();fireEvent.click(screen.getByText("Edit"));
  const signal=fetcher.mock.calls[0][1].signal;unmount();expect(signal.aborted).toBe(true);
});
