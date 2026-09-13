// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ResearchWorkspace } from "@/components/records/ResearchWorkspace";
import { emptyState } from "../contracts";
import type { ReactNode } from "react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
// Discovery has its own request lifecycle and component coverage.
vi.mock("@/components/records/BranchDiscovery", () => ({
  BranchDiscovery: () => null,
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
  useLocale: () => ({ locale: "en" }),
}));
vi.mock("@/components/records/RecordScanUploader", () => ({
  RecordScanUploader: () => <div>Document uploader</div>,
}));
vi.mock("@/components/records/RecordReviewPanel", () => ({
  RecordReviewPanel: ({
    onDraftChange,
    onDone,
  }: {
    onDraftChange: (value: unknown) => Promise<void>;
    onDone: (summary: {
      failed: number;
      results: Array<{ message: string }>;
    }) => void;
  }) => (
    <>
      <button
        onClick={() =>
          void onDraftChange({ note: "unsaved choice" }).catch(() => {})
        }
      >
        Save test review
      </button>
      <button
        onClick={() =>
          onDone({ failed: 1, results: [{ message: "stale_review" }] })
        }
      >
        Conflicting test approval
      </button>
    </>
  ),
}));
vi.mock("@/components/records/ReviewDialog", () => ({
  ReviewDialog: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
const investigation = {
  id: "case",
  title: "Find Jan's parents",
  status: "draft",
  person_id: "jan",
  revision: 1,
  updated_at: "2026-09-09T10:00:00Z",
  state: emptyState(),
};
const initial = {
  enabled: true,
  queueConfigured: true,
  investigations: [investigation],
  persons: [
    { id: "jan", name: "Jan Meijer", birth: "1844" },
    { id: "anna", name: "Anna Meijer", birth: "1846" },
  ],
};
let running = false;
let commands: Array<Record<string, unknown>>;
beforeEach(() => {
  running = false;
  commands = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), "https://example.test");
      if (init?.method === "POST") {
        commands.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true, investigation });
      }
      if (url.searchParams.has("browse")) {
        const level = url.searchParams.get("archiveNumber")
          ? 3
          : url.searchParams.get("archive")
            ? 2
            : 1;
        return Response.json({
          browse: {
            level,
            items: [
              {
                id: ["A", "B", "42"][level - 1],
                title: ["Delft archive", "Birth register", "Births 1844"][
                  level - 1
                ],
                count: 10,
                url: "",
              },
            ],
          },
        });
      }
      if (url.searchParams.has("id"))
        return Response.json({
          investigation,
          evidence: [],
          drafts: [],
          jobs: running
            ? [{ status: "running", searches: 1, reserved_cents: 10 }]
            : [],
          steps: [],
          watch: null,
          checks: [],
        });
      return Response.json(initial);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function start() {
  return render(
    <ResearchWorkspace
      treeId="tree"
      focus={{ id: "jan", name: "Jan Meijer", deceased: true }}
      initialResearch={initial}
    />,
  );
}
async function saved() {
  start();
  fireEvent.click(screen.getByText("Saved research (1)"));
  fireEvent.click(screen.getByRole("button", { name: /Find Jan's parents/ }));
  await screen.findByRole("heading", { name: "Let AI search the archives" });
}
function tools() {
  fireEvent.click(screen.getByText("Notes, timeline & more"));
}
it("returns from Collections to the untouched start question", async () => {
  start();
  fireEvent.change(
    screen.getByLabelText("Looking for something specific? (optional)"),
    { target: { value: "Find a marriage" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  await screen.findByRole("button", { name: /Delft archive/ });
  fireEvent.click(screen.getByRole("button", { name: "Back to research" }));
  expect(
    (
      screen.getByLabelText(
        "Looking for something specific? (optional)",
      ) as HTMLInputElement
    ).value,
  ).toBe("Find a marriage");
  expect(screen.getByText("Jan Meijer")).toBeTruthy();
  expect(commands).toEqual([]);
});
it("returns to the same case and Sources view, then can return to the start", async () => {
  await saved();
  fireEvent.click(screen.getByRole("button", { name: "Sources" }));
  tools();
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.click(screen.getByRole("button", { name: "Back to research" }));
  expect(
    screen
      .getByRole("button", { name: "Sources" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    screen.getByRole("heading", { name: "Find Jan's parents" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "All research" }));
  expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
});
it("starts with an ancestor alone without requiring the user to write a prompt", async () => {
  start();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: "Let AI search the archives" });
  expect(commands[0]).toMatchObject({
    action: "create",
    personId: "jan",
    text: "Find records for Jan Meijer",
  });
  expect(commands.some((c) => c.action === "run")).toBe(false);
});
it("shows three main views while keeping manual search, deeper research and exports accessible", async () => {
  await saved();
  expect(
    within(
      screen.getByRole("navigation", { name: "Archive research" }),
    ).getAllByRole("button"),
  ).toHaveLength(3);
  expect(
    screen.getByText("More research options").closest("details")?.open,
  ).toBe(false);
  expect(
    screen.getByText("Search archives yourself").closest("details")?.open,
  ).toBe(false);
  fireEvent.click(screen.getByText("Search archives yourself"));
  expect(
    screen.getByRole("textbox", { name: "Name or exact phrase" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("More research options"));
  expect(screen.getByRole("button", { name: "Deep research" })).toBeTruthy();
  expect(
    screen.getByRole("checkbox", { name: "Watch for new evidence weekly" }),
  ).toBeTruthy();
  tools();
  expect(
    screen.getByRole("button", { name: "Export research JSON" }),
  ).toBeTruthy();
});
it("cannot start a deep run while another run is active", async () => {
  running = true;
  await saved();
  fireEvent.click(screen.getByText("More research options"));
  expect(
    (screen.getByRole("button", { name: "Deep research" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.getByRole("button", { name: "Stop research" })).toBeTruthy();
});
it("browses back one level and applies a chosen collection to manual search", async () => {
  await saved();
  tools();
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  fireEvent.click(await screen.findByRole("button", { name: /Delft archive/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Birth register/ }),
  );
  await screen.findByRole("button", { name: /Births 1844/ });
  fireEvent.click(screen.getByRole("button", { name: "Back one level" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Birth register/ }),
  );
  fireEvent.click(await screen.findByRole("button", { name: /Births 1844/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: "Name or exact phrase" }),
    ).toBeTruthy(),
  );
  fireEvent.click(screen.getByText("Advanced filters"));
  expect(
    (screen.getByLabelText("Archive code") as HTMLInputElement).value,
  ).toBe("A");
  expect(
    (screen.getByLabelText("Archive number") as HTMLInputElement).value,
  ).toBe("B");
  expect(
    (screen.getByLabelText("Inventory number") as HTMLInputElement).value,
  ).toBe("42");
});

it("keeps a way back when the collections request fails", async () => {
  start();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Back to research" }));
  expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
});
it("uses the newly selected ancestor for a prompt-free investigation", async () => {
  start();
  fireEvent.click(screen.getByText("Choose someone else"));
  fireEvent.change(
    screen.getByRole("combobox", { name: "Who are you researching?" }),
    { target: { value: "anna" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: "Let AI search the archives" });
  expect(commands[0]).toMatchObject({
    action: "create",
    personId: "anna",
    text: "Find records for Anna Meijer",
  });
});

it("switches research sections without losing the open investigation", async () => {
  const props = { treeId: "tree", focus: null, initialResearch: initial };
  const view = render(<ResearchWorkspace {...props} section="search" />);
  fireEvent.click(screen.getByText("Saved research (1)"));
  fireEvent.click(screen.getByRole("button", { name: /Find Jan's parents/ }));
  await screen.findByRole("heading", { name: "Let AI search the archives" });
  view.rerender(<ResearchWorkspace {...props} section="notes" />);
  expect(
    screen.getByRole("heading", { name: "Find Jan's parents" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("navigation", { name: "Your research desk" }),
  ).toBeNull();
  view.rerender(<ResearchWorkspace {...props} section="catalog" />);
  expect(screen.getByRole("heading", { name: "Collections" })).toBeTruthy();
  view.rerender(<ResearchWorkspace {...props} section="search" />);
  expect(
    screen.getByRole("heading", { name: "Find Jan's parents" }),
  ).toBeTruthy();
});

it.each(["evidence", "branch", "timeline", "notes", "history"] as const)(
  "opens %s directly without falling back to the search form",
  async (section) => {
    render(
      <ResearchWorkspace
        treeId="tree"
        focus={null}
        initialResearch={initial}
        section={section}
      />,
    );
    expect(
      screen.queryByLabelText("Looking for something specific? (optional)"),
    ).toBeNull();
    expect(
      screen.getByText("Choose a saved investigation to open this section."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Find Jan's parents/ }));
    await screen.findByRole("heading", { name: "Find Jan's parents" });
    expect(
      screen.queryByRole("heading", { name: "Let AI search the archives" }),
    ).toBeNull();
    if (section === "notes")
      expect(screen.getByLabelText("Research notes")).toBeTruthy();
    if (section === "timeline")
      expect(
        screen.getByText(
          "No dated sources yet. Collect evidence to build this timeline.",
        ),
      ).toBeTruthy();
    if (section === "history")
      expect(
        screen.getByText(
          "No searches recorded yet. Your search history will appear here.",
        ),
      ).toBeTruthy();
  },
);

it("preserves unsaved notes across section changes without reloading the investigation", async () => {
  const props = { treeId: "tree", focus: null, initialResearch: initial };
  const view = render(<ResearchWorkspace {...props} section="notes" />);
  fireEvent.click(screen.getByRole("button", { name: /Find Jan's parents/ }));
  const notes = await screen.findByLabelText("Research notes");
  fireEvent.change(notes, {
    target: { value: "Check the original marriage record" },
  });
  const calls = vi.mocked(fetch).mock.calls.length;
  view.rerender(<ResearchWorkspace {...props} section="history" />);
  view.rerender(<ResearchWorkspace {...props} section="notes" />);
  expect(
    (screen.getByLabelText("Research notes") as HTMLTextAreaElement).value,
  ).toBe("Check the original marriage record");
  expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
});

it("refreshes a conflict revision without replaying a write or discarding notes", async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  let revision = 1;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (init?.method === "POST") {
      commands.push(JSON.parse(String(init.body)));
      revision = 2;
      return Response.json({ error: "stale_investigation" }, { status: 409 });
    }
    const response = await original(input, init);
    if (String(input).includes("?id=")) {
      const body = await response.json();
      return Response.json({
        ...body,
        investigation: { ...body.investigation, revision },
      });
    }
    return response;
  });
  render(
    <ResearchWorkspace
      treeId="tree"
      focus={null}
      initialResearch={initial}
      section="notes"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Find Jan's parents/ }));
  const notes = await screen.findByLabelText("Research notes");
  fireEvent.change(notes, {
    target: { value: "Keep my unsaved evidence note" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save notes" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Save notes" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(commands).toHaveLength(1);
  expect(commands[0].revision).toBe(1);
  expect((notes as HTMLTextAreaElement).value).toBe(
    "Keep my unsaved evidence note",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save notes" }));
  await waitFor(() => expect(commands).toHaveLength(2));
  expect(commands[1].revision).toBe(2);
});

it("blocks queued draft saves after a conflict until the user accepts the fetched revision", async () => {
  const draft = {
    id: "draft",
    version: 1,
    status: "review",
    plan: {
      source: { title: "Test source", citation: "Archive" },
      persons: [],
      relations: [],
    },
  };
  let posts = 0;
  const original = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        commands.push(JSON.parse(String(init.body)));
        posts++;
        if (posts === 1) {
          draft.version = 3;
          return Response.json({ error: "stale_review" }, { status: 409 });
        }
        return Response.json({ version: 4 });
      }
      if (String(input).includes("?id="))
        return Response.json({
          investigation,
          drafts: [draft],
          evidence: [],
          jobs: [],
          steps: [],
          checks: [],
        });
      return original(input, init);
    }),
  );
  await saved();
  fireEvent.click(screen.getByRole("button", { name: /Review.*\(1\)/ }));
  fireEvent.click(
    screen.getByRole("button", { name: "Review proposed changes" }),
  );
  const save = screen.getByRole("button", { name: "Save test review" });
  fireEvent.click(save);
  fireEvent.click(save);
  const retry = await screen.findByRole("button", {
    name: "Use latest revision for my next save",
  });
  expect(posts).toBe(1);
  fireEvent.click(retry);
  expect(posts).toBe(1);
  fireEvent.click(save);
  await waitFor(() => expect(posts).toBe(2));
  expect(commands[1]).toMatchObject({
    draftVersion: 3,
    selections: { note: "unsaved choice" },
  });
  draft.version = 5;
  fireEvent.click(
    screen.getByRole("button", { name: "Conflicting test approval" }),
  );
  const approvalRetry = await screen.findByRole("button", {
    name: "Use latest revision for my next save",
  });
  fireEvent.click(save);
  expect(posts).toBe(2);
  fireEvent.click(approvalRetry);
  fireEvent.click(save);
  await waitFor(() => expect(posts).toBe(3));
  expect(commands[2]).toMatchObject({ draftVersion: 5 });
});
