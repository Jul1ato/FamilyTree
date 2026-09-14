// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  act,
  screen,
  waitFor,
} from "@testing-library/react";
import {QueryProvider} from "@/lib/query/provider";
import { CollaborationProvider } from "@/components/collaboration/Provider";
import {
  ExplanationField,
  useExplanation,
} from "@/components/collaboration/ExplanationField";
import {
  DiscussionPanel,
  SafeText,
} from "@/components/collaboration/DiscussionPanel";
import { HistoryNotes } from "@/components/collaboration/HistoryNotes";
import { Inbox } from "@/components/collaboration/Inbox";
import {
  HistoryCollaboration,
  ChangeCollaboration,
} from "@/components/collaboration/HistoryCollaboration";
import type { Discussion } from "@/lib/collaboration/types";
import type { ChangeRow } from "@/lib/changes/types";
vi.mock("@/lib/supabase/client",()=>({createSupabaseBrowserClient:()=>({auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe:()=>{}}}})}})}));
let querySession=0;
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/i18n/context", () => ({ useLocale: () => ({ locale: "en" }) }));
const TREE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  DISCUSSION = "bbbbbbbb-0000-4000-8000-000000000001";
const fixture: Discussion = {
  id: DISCUSSION,
  userId: "viewer",
  starterId: "owner",
  resolved: false,
  canModerate: false,
  canExplain: false,
  canResolve: false,
  muted: false,
  changes: [
    {
      id: "change",
      personId: "person",
      personName: "Deleted person",
      relatedPersonName: null,
      actorName: "Builder",
      action: "delete",
      entityType: "person",
      createdAt: "2026-09-01T12:00:00Z",
    },
  ],
  posts: [],
};
function wrap(children: React.ReactNode, enabled = true) {
  return (
    <QueryProvider scope={{userId:`test-${querySession++}`,treeId:TREE,accessScope:"viewer:1"}}><CollaborationProvider enabled={enabled}>{children}</CollaborationProvider></QueryProvider>
  );
}
function mockApi(
  handler: (action: string, data: Record<string, unknown>) => unknown,
) {
  const fetch = vi.fn(async (_url: unknown, options?: RequestInit) => {
    const { action, data } = JSON.parse(String(options?.body));
    const result = await handler(action, data);
    return new Response(JSON.stringify(result), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
beforeEach(() => push.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("collaboration journey", () => {
  it("keeps optional explanations collapsed, offers reasons, and preserves operation IDs for retries", () => {
    const submitted: unknown[] = [];
    function Form() {
      const x = useExplanation();
      return (
        <>
          <ExplanationField value={x.text} onChange={x.setText} />
          <button
            onClick={() => submitted.push(x.context({ personId: "person" }))}
          >
            Save edit
          </button>
        </>
      );
    }
    const { container } = render(wrap(<Form />));
    expect(container.querySelector("details")?.open).toBe(false);
    fireEvent.click(screen.getByText("Save edit"));
    fireEvent.click(screen.getByText("Save edit"));
    expect(submitted[0]).toEqual(submitted[1]);
    expect(submitted[0]).toMatchObject({ body: "", sourceUrl: "" });
    fireEvent.click(screen.getByText("Duplicate person"));
    fireEvent.click(screen.getByText("Save edit"));
    expect(submitted[2]).toMatchObject({ body: "Duplicate person" });
    expect(submitted[2]).not.toEqual(submitted[0]);
  });
  it("keeps retry IDs for both stages of a person-and-burial save", () => {
    const { result } = renderHook(useExplanation, {
      wrapper: ({ children }) => wrap(children),
    });
    const person = result.current.context({ kind: "person" });
    const burial = result.current.context({ kind: "burial" });
    expect(person?.operationId).not.toBe(burial?.operationId);
    expect(result.current.context({ kind: "person" })).toEqual(person);
    expect(result.current.context({ kind: "burial" })).toEqual(burial);
    act(() => result.current.reset());
    expect(result.current.context({ kind: "person" })?.operationId).not.toBe(
      person?.operationId,
    );
  });
  it("keeps a failed reply draft and reuses its request ID", async () => {
    let failures = 1;
    const sent: Record<string, unknown>[] = [];
    mockApi((action, data) => {
      if (action === "members") return [{ id: "owner", name: "Builder" }];
      if (action === "post") {
        sent.push(data);
        if (failures-- > 0) throw new Error("offline");
        return { id: DISCUSSION };
      }
      return fixture;
    });
    render(wrap(<DiscussionPanel treeId={TREE} discussionId={DISCUSSION} />));
    const input = await screen.findByRole("textbox", { name: "Reply" });
    fireEvent.change(input, {
      target: { value: "Why was this person deleted?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await screen.findByRole("alert");
    expect((input as HTMLTextAreaElement).value).toBe(
      "Why was this person deleted?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(sent.length).toBe(2));
    expect(sent[0].requestId).toBe(sent[1].requestId);
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(""));
  });
  it("lets viewers reply and mention members without offering author-only controls", async () => {
    const calls: Record<string, unknown>[] = [];
    mockApi((a, d) =>
      a === "members"
        ? [{ id: "owner", name: "Builder" }]
        : a === "post"
          ? (calls.push(d), { id: DISCUSSION })
          : fixture,
    );
    render(wrap(<DiscussionPanel treeId={TREE} discussionId={DISCUSSION} />));
    await screen.findByRole("textbox", { name: "Reply" });
    expect(screen.queryByText("Add explanation or correction")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), {
      target: { value: "Check this source" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mention a member" }));
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "owner" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].mentions).toEqual(["owner"]);
  });
  it("renders user text safely and never turns javascript into a link", () => {
    const { container } = render(
      <SafeText
        text={
          "<img src=x onerror=alert(1)> javascript:alert(1) https://example.test/record"
        }
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("https://example.test/record");
    expect(link.getAttribute("rel")).toContain("noopener");
  });
  it("marks Inbox entries read and keeps a stable discussion link", async () => {
    const calls: string[] = [];
    const item = {
      id: "event",
      discussion_id: DISCUSSION,
      kind: "reply",
      created_at: "2026-09-01T12:00:00Z",
      read_at: null,
      resolved: false,
      actor_name: "Builder",
      person_name: "Deleted person",
    };
    mockApi((a) => {
      calls.push(a);
      return {
        asOf: "2026-09-09T12:00:00Z",
        unread: a === "read" ? 0 : 1,
        items: [{ ...item, read_at: a === "read" ? "now" : null }],
      };
    });
    render(wrap(<Inbox treeId={TREE} />));
    const link = await screen.findByRole("link", { name: /New reply/ });
    expect(link.getAttribute("href")).toBe(
      `/t/${TREE}/discussions/${DISCUSSION}`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(calls).toContain("read"));
  });
  it("keeps grouping restricted to the author's changes and sends one explanation", async () => {
    const own = { id: "one", is_self: true } as ChangeRow;
    const other = { id: "two", is_self: false } as ChangeRow;
    const next = { id: "three", is_self: true } as ChangeRow;
    let group: Record<string, unknown> | undefined;
    mockApi((a, d) =>
      a === "summaries"
        ? []
        : a === "group"
          ? ((group = d), { id: DISCUSSION })
          : {},
    );
    render(
      wrap(
        <HistoryCollaboration treeId={TREE} rows={[own, other, next]}>
          {[own, other, next].map((row) => (
            <ChangeCollaboration key={row.id} treeId={TREE} row={row} />
          ))}
        </HistoryCollaboration>,
      ),
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Explain several changes" }),
    );
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    boxes.forEach((box) => fireEvent.click(box));
    fireEvent.change(screen.getByRole("textbox", { name: "Explanation" }), {
      target: { value: "Duplicate family" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Group with one explanation" }),
    );
    await waitFor(() =>
      expect(group).toMatchObject({
        changeIds: ["one", "three"],
        body: "Duplicate family",
      }),
    );
    expect(push).toHaveBeenCalledWith(`/t/${TREE}/discussions/${DISCUSSION}`);
  });
  it("shows conversations oldest first and keeps reply tools tucked away", async () => {
    const post = (id: string, body: string, created_at: string) => ({
      id,
      body,
      created_at,
      author_id: "owner",
      author_name: "Builder",
      kind: "reply" as const,
      source_url: null,
      mentions: [],
      edited_at: null,
      removed_at: null,
    });
    mockApi((a) =>
      a === "members"
        ? []
        : {
            ...fixture,
            posts: [
              post("old", "Original explanation", "2026-09-08T12:00:00Z"),
              post("new", "New reply", "2026-09-09T12:00:00Z"),
            ],
          },
    );
    const { container } = render(
      wrap(<DiscussionPanel treeId={TREE} discussionId={DISCUSSION} />),
    );
    await screen.findByRole("textbox", { name: "Reply" });
    expect(container.querySelectorAll("article p")[0].textContent).toBe(
      "Original explanation",
    );
    expect(
      screen.queryByRole("textbox", { name: "Source link (optional)" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a source" }));
    expect(
      screen.getByRole("textbox", { name: "Source link (optional)" }),
    ).toBeTruthy();
    expect(container.querySelector("details")?.open).toBe(false);
  });
  it("filters unread updates without hiding the all-updates list", async () => {
    mockApi(() => ({
      asOf: "2026-09-09T12:00:00Z",
      unread: 1,
      items: [
        {
          id: "unread",
          discussion_id: DISCUSSION,
          kind: "reply",
          created_at: "2026-09-09T12:00:00Z",
          read_at: null,
          actor_name: "Anna",
          person_name: "Unread person",
          resolved: false,
        },
        {
          id: "read",
          discussion_id: DISCUSSION,
          kind: "reply",
          created_at: "2026-09-08T12:00:00Z",
          read_at: "2026-09-09T12:00:00Z",
          actor_name: "Pieter",
          person_name: "Read person",
          resolved: false,
        },
      ],
    }));
    render(wrap(<Inbox treeId={TREE} />));
    await screen.findByText("Read person");
    fireEvent.click(screen.getByRole("button", { name: /^Unread/ }));
    expect(screen.queryByText("Read person")).toBeNull();
    expect(screen.getByText("Unread person")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All updates" }));
    expect(screen.getByText("Read person")).toBeTruthy();
  });
  it("reads full notes and corrections inside History without opening a discussion", async () => {
    const row = { id: "change", is_self: false } as ChangeRow;
    const longNote = "I merged the duplicate record. ".repeat(20);
    const actions: string[] = [];
    const note = {
      id: "note",
      author_id: "owner",
      author_name: "Builder",
      kind: "explanation",
      body: "Original explanation",
      source_url: "https://example.test/source",
      mentions: [],
      created_at: "2026-09-01T12:00:00Z",
      edited_at: null,
      removed_at: null,
    };
    mockApi((a) => {
      actions.push(a);
      return a === "summaries"
        ? [
            {
              changeId: row.id,
              discussionId: DISCUSSION,
              explanation: longNote,
              sourceUrl: null,
              replyCount: 1,
              resolved: false,
            },
          ]
        : {
            ...fixture,
            posts: [
              note,
              {
                ...note,
                id: "reply",
                kind: "reply",
                body: "A separate question",
              },
              { ...note, id: "correction", body: longNote },
            ],
          };
    });
    render(
      wrap(
        <HistoryCollaboration treeId={TREE} rows={[row]}>
          <ChangeCollaboration treeId={TREE} row={row} />
        </HistoryCollaboration>,
      ),
    );
    await screen.findByText("Why this changed");
    expect(
      screen.getByText(/I merged the duplicate record/).textContent?.length,
    ).toBeLessThan(longNote.length);
    fireEvent.click(screen.getByRole("button", { name: "Read notes" }));
    await screen.findByText("Original explanation");
    expect(screen.getByText(/I merged the duplicate record/).textContent).toBe(
      longNote,
    );
    expect(screen.queryByText("A separate question")).toBeNull();
    expect(
      screen.getAllByRole("link", { name: "View source" })[0].getAttribute("href"),
    ).toBe("https://example.test/source");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(actions.every((a) => ["summaries", "discussion"].includes(a))).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close notes" }));
    expect(screen.queryByText("Original explanation")).toBeNull();
  });
  it("retries loading notes without creating a discussion", async () => {
    let fail = true;
    const actions: string[] = [];
    mockApi((a) => {
      actions.push(a);
      if (fail) {
        fail = false;
        throw new Error("offline");
      }
      return { ...fixture, posts: [] };
    });
    render(
      wrap(
        <HistoryNotes
          treeId={TREE}
          summary={{
            changeId: "change",
            discussionId: DISCUSSION,
            explanation: "Saved context",
            replyCount: 0,
            resolved: false,
          }}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Read notes" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("No explanation was added to these changes.");
    expect(actions).toEqual(["discussion", "discussion"]);
    expect(push).not.toHaveBeenCalled();
  });
  it("makes no collaboration requests when the rollout flag is off", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(wrap(<Inbox treeId={TREE} />, false));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/unavailable/)).toBeTruthy();
  });
});
