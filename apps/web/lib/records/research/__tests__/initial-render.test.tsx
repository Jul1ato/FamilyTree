// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { RecordsWorkspace } from "@/components/records/RecordsWorkspace";
import type { ResearchBootstrap } from "../index";
// Discovery has its own request lifecycle and component coverage.
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/components/records/BranchDiscovery", () => ({
  BranchDiscovery: () => null,
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
  useLocale: () => ({ locale: "en" }),
}));
vi.mock("next/dynamic", () => ({
  default: () => () => <div>Legacy archive search</div>,
}));
vi.mock("@/components/records/RecordScanUploader", () => ({
  RecordScanUploader: () => <div>Legacy scan uploader</div>,
  errorText: () => "error",
}));
vi.mock("@/components/records/FindsPanel", () => ({
  FindsPanel: () => <div>Finds</div>,
}));
vi.mock("@/components/records/RecordReviewPanel", () => ({
  RecordReviewPanel: () => null,
}));
vi.mock("@/components/records/ReviewDialog", () => ({
  ReviewDialog: () => null,
}));
const initial: ResearchBootstrap = {
  enabled: true,
  queueConfigured: true,
  investigations: [
    { id: "case", title: "Find Jan's parents", status: "draft" },
  ],
  persons: [{ id: "jan", name: "Jan Meijer", birth: "1844" }],
};
const workspace = (initialResearch = initial) => (
  <RecordsWorkspace
    treeId="tree"
    modeCeiling="review"
    availableProviders={["openarch"]}
    aiConfigured
    focus={{ id: "jan", name: "Jan Meijer", deceased: true }}
    initialHints={[]}
    initialResearch={initialResearch}
  />
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("includes research, saved cases and ancestors in server HTML without legacy panels", () => {
  const html = renderToString(workspace());
  expect(html).toContain("Archive research");
  expect(html).toContain("Looking for something specific? (optional)");
  expect(html).toContain("Find Jan&#x27;s parents");
  expect(html).toContain("1844");
  expect(html).not.toContain("Legacy scan uploader");
  expect(html).not.toContain("Legacy archive search");
});
it("keeps the initial workspace visible without waiting for browser requests", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  render(workspace());
  expect(screen.getByRole("region", { name: "Archive research" })).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Saved research (1)"));
  expect(
    screen.getByRole("button", { name: /Find Jan's parents/ }),
  ).toBeTruthy();
  expect(screen.queryByText("Legacy scan uploader")).toBeNull();
});
it("keeps disabled environments on the original layout", () => {
  const html = renderToString(workspace({ ...initial, enabled: false }));
  expect(html).not.toContain("Archive research");
  expect(html).toContain("Legacy scan uploader");
  expect(html).toContain("Legacy archive search");
});
it("retains the research shell and a visible error when the server read fails", () => {
  const html = renderToString(
    workspace({ ...initial, investigations: [], error: true }),
  );
  expect(html).toContain("Archive research");
  expect(html).toContain('role="alert"');
  expect(html).not.toContain("Legacy scan uploader");
});
it("restores initial ancestors when a filtered search is cleared", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ json: async () => ({ persons: [] }) }),
  );
  render(workspace());
  fireEvent.click(screen.getByText("Choose someone else"));
  const search = screen.getByPlaceholderText("Search for an ancestor");
  fireEvent.change(search, { target: { value: "Nobody" } });
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(screen.queryByRole("option", { name: "Jan Meijer 1844" })).toBeNull();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("option", { name: "Jan Meijer 1844" })).toBeTruthy();
});
