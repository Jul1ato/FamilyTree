// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    auth: {
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  }),
}));
vi.mock("@/lib/tree/cache", () => ({
  authorizeTreeCache: () => () => {},
  clearTreeCacheSession: vi.fn(),
  deleteTreePayload: vi.fn(),
}));
import { QueryProvider } from "./provider";
import {
  CollaborationProvider,
  useSharedInbox,
} from "@/components/collaboration/Provider";
let session = 0;
function Consumer() {
  const q = useSharedInbox();
  return <span>{q.data ? "Loaded" : "Waiting"}</span>;
}
function mount(ready = true) {
  return render(
    <QueryProvider
      scope={{
        userId: `poll-${session++}`,
        treeId: "tree",
        accessScope: "viewer:1",
      }}
    >
      <CollaborationProvider enabled>
        {ready && <div data-perf-ready="true" />}
        <Consumer />
        <Consumer />
      </CollaborationProvider>
    </QueryProvider>,
  );
}
const body = { unread: 0, items: [] };
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("shares one poll, waits for usable content, and pauses when hidden", async () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const fetch = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetch);
  const app = mount(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(fetch).not.toHaveBeenCalled();
  const marker = document.createElement("div");
  marker.dataset.perfReady = "true";
  document.body.append(marker);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText("Loaded")).toHaveLength(2);
  visibility.mockReturnValue("hidden");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(120000);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  app.unmount();
  marker.remove();
});
it("backs off 5/15/30/60 seconds and honors a longer Retry-After despite focus events", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const fetch = vi.fn(async () => new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  for (const [index, delay] of [5000, 15000, 30000, 60000].entries()) {
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(delay - 1);
    });
    expect(fetch).toHaveBeenCalledTimes(index + 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetch).toHaveBeenCalledTimes(index + 2);
  }
  fetch.mockImplementation(
    async () =>
      new Response("{}", { status: 429, headers: { "Retry-After": "120" } }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  const calls = fetch.mock.calls.length;
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(119999);
  });
  expect(fetch).toHaveBeenCalledTimes(calls);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(fetch).toHaveBeenCalledTimes(calls + 1);
});
