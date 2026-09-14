// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  callbacks: new Set<(event: string, session: unknown) => void>(),
  clear: vi.fn(),
  authorize: vi.fn(() => () => {}),
}));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    auth: {
      onAuthStateChange: (fn: (event: string, session: unknown) => void) => {
        mock.callbacks.add(fn);
        return {
          data: {
            subscription: { unsubscribe: () => mock.callbacks.delete(fn) },
          },
        };
      },
    },
  }),
}));
vi.mock("@/lib/tree/cache", () => ({
  authorizeTreeCache: mock.authorize,
  clearTreeCacheSession: mock.clear,
  deleteTreePayload: vi.fn(),
}));
import {
  QueryProvider,
  SessionCacheBoundary,
  useSessionQuery,
  useSessionViewState,
} from "./provider";
import { QueryError } from "./store";
let index = 0;
const loader = vi.fn(async () => "Family content");
function Read() {
  const result = useSessionQuery("insights", null, loader);
  const [draft, setDraft] = useSessionViewState("draft", "");
  return (
    <>
      <span>{result.data}</span>
      <input
        aria-label="draft"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button onClick={() => void result.refresh()}>Refresh</button>
    </>
  );
}
function wrapper(children: React.ReactNode, userId = `user-${index++}`) {
  return (
    <QueryProvider scope={{ userId, treeId: "tree", accessScope: "viewer:1" }}>
      {children}
    </QueryProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  loader.mockResolvedValue("Family content");
});
it("retains unsaved input on an in-app revisit", async () => {
  const user = `user-${index++}`;
  const a = render(wrapper(<Read />, user));
  await screen.findByText("Family content");
  fireEvent.change(screen.getByLabelText("draft"), {
    target: { value: "Unsent question" },
  });
  a.unmount();
  render(wrapper(<Read />, user));
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe(
    "Unsent question",
  );
  expect(loader).toHaveBeenCalledTimes(1);
});
it("clears rendered data immediately on revocation", async () => {
  render(wrapper(<Read />));
  await screen.findByText("Family content");
  loader.mockRejectedValueOnce(new QueryError(403, "forbidden"));
  fireEvent.click(screen.getByText("Refresh"));
  await waitFor(() => expect(screen.queryByText("Family content")).toBeNull());
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(mock.clear).toHaveBeenCalled();
});
it("clears old account data and drafts on logout outside the tree", async () => {
  const user = `user-${index++}`;
  const boundary = render(<SessionCacheBoundary />);
  const tree = render(wrapper(<Read />, user));
  await screen.findByText("Family content");
  fireEvent.change(screen.getByLabelText("draft"), {
    target: { value: "Private draft" },
  });
  tree.unmount();
  await act(async () => {
    for (const fn of mock.callbacks) fn("SIGNED_OUT", null);
  });
  boundary.unmount();
  render(wrapper(<Read />, user));
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe("");
  await screen.findByText("Family content");
  expect(loader).toHaveBeenCalledTimes(2);
});
it("hides the prior account when auth switches in place", async () => {
  render(wrapper(<Read />));
  await screen.findByText("Family content");
  await act(async () => {
    for (const fn of mock.callbacks) fn("SIGNED_IN", { user: { id: "other" } });
  });
  expect(screen.queryByText("Family content")).toBeNull();
  expect(mock.clear).toHaveBeenCalled();
});


it("does not restore cleared session view state from a delayed writer", async () => {
  const {sessionViewSlot,clearSessionViewState}=await import("./provider");
  const scope={userId:"u",treeId:"t",accessScope:"owner:1"};
  const old=sessionViewSlot<{zoom:number}>(scope,"viewport");
  old.write({zoom:2});expect(sessionViewSlot(scope,"viewport").read()).toEqual({zoom:2});
  clearSessionViewState();old.write({zoom:3});expect(sessionViewSlot(scope,"viewport").read()).toBeUndefined();
  const current=sessionViewSlot(scope,"viewport");current.write({zoom:4});
  expect(sessionViewSlot({...scope,userId:"other"},"viewport").read()).toBeUndefined();
  expect(sessionViewSlot({...scope,accessScope:"viewer:2"},"viewport").read()).toBeUndefined();
  expect(sessionViewSlot(null,"viewport").read()).toBeUndefined();
  clearSessionViewState();
});
