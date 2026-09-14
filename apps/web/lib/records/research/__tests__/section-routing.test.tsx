// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSyncExternalStore, useState, type ComponentProps } from "react";
import { ResearchPageWorkspace } from "@/components/records/ResearchPageWorkspace";
import { navigateResearchView } from "../navigation";
import { TreeNav } from "@/components/nav/TreeNav";
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(
    (notify) => { window.addEventListener("popstate", notify); return () => window.removeEventListener("popstate", notify); },
    () => window.location.search,
  )),
}));
vi.mock("next/link", () => ({ default: ({ prefetch: _prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => <a {...props} /> }));
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en" }), useT: () => (key: string) => key }));
vi.mock("@/components/collaboration/Inbox", () => ({ useInbox: () => ({ enabled: false }) }));
vi.mock("@/components/collaboration/Provider", () => ({ useCollaborationLabels: () => ({}) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("@/components/records/RecordsWorkspace", () => ({ RecordsWorkspace: ({ view }: { view: string }) => {
  const [draft, setDraft] = useState("");
  return <><p data-testid="view">{view}</p><input aria-label="draft" value={draft} onChange={event => setDraft(event.target.value)} /></>;
} }));
beforeEach(() => {
  window.history.replaceState(null, "", "/t/tree/records?section=search&personId=ancestor");
  const push = window.history.pushState.bind(window.history);
  // Next patches native history to notify useSearchParams subscribers.
  vi.spyOn(window.history, "pushState").mockImplementation((state, title, url) => {
    push(state, title, url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("has one Research link and preserves mounted state across internal navigation and browser history", async () => {
  render(<><TreeNav treeId="tree" email="test@example.test" userId="user" accountName={null} accountAvatarUrl={null} canAdmin canViewRecords trashCount={0} />
    <ResearchPageWorkspace treeId="tree" focus={null} modeCeiling="review" availableProviders={[]} aiConfigured />
  </>);
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "unsaved" } });
  expect(screen.getByRole("link", { name: "navResearch" }).getAttribute("href")).toBe("/t/tree/records");
  expect(screen.queryByRole("button", { name: "navResearch" })).toBeNull();
  act(() => navigateResearchView("notes"));
  expect(screen.getByTestId("view").textContent).toBe("notes");
  expect(window.location.search).toContain("personId=ancestor");
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => { window.history.back(); });
  await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("search"));
  await act(async () => { window.history.forward(); });
  await waitFor(() => expect(screen.getByTestId("view").textContent).toBe("notes"));
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe("unsaved");
});

it("opens the records inbox and returns to the investigation without losing state", () => {
  window.history.replaceState(null, "", "/t/tree/records?section=evidence&personId=ancestor");
  render(<ResearchPageWorkspace treeId="tree" focus={null} modeCeiling="review" availableProviders={[]} aiConfigured />);
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "unsaved" } });
  fireEvent.click(screen.getByRole("button", { name: "Records to review" }));
  expect(screen.getByTestId("view").textContent).toBe("records");
  expect(screen.getByRole("button", { name: "Records to review" }).getAttribute("aria-current")).toBe("page");
  expect(window.location.search).toContain("personId=ancestor");
  fireEvent.click(screen.getByRole("button", { name: "Investigations" }));
  expect(screen.getByTestId("view").textContent).toBe("evidence");
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe("unsaved");
});
it("keeps direct record-review links selected and provides a way back", () => {
  window.history.replaceState(null, "", "/t/tree/records?hintId=hint");
  render(<ResearchPageWorkspace treeId="tree" focus={null} modeCeiling="review" availableProviders={[]} aiConfigured />);
  expect(screen.getByTestId("view").textContent).toBe("records");
  fireEvent.click(screen.getByRole("button", { name: "Investigations" }));
  expect(screen.getByTestId("view").textContent).toBe("search");
  expect(window.location.search).not.toContain("hintId");
});
it("exposes discovery in the main navigation and preserves the investigation on return", () => {
  window.history.replaceState(null, "", "/t/tree/records?section=evidence");
  render(<ResearchPageWorkspace treeId="tree" focus={null} modeCeiling="review" availableProviders={[]} aiConfigured />);
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "unsaved" } });
  fireEvent.click(screen.getByRole("button", { name: "Branch discovery" }));
  expect(screen.getByTestId("view").textContent).toBe("discovery");
  expect(screen.getByRole("button", { name: "Branch discovery" }).getAttribute("aria-current")).toBe("page");
  expect(window.location.search).toContain("section=discovery");
  fireEvent.click(screen.getByRole("button", { name: "Investigations" }));
  expect(screen.getByTestId("view").textContent).toBe("evidence");
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe("unsaved");
});
