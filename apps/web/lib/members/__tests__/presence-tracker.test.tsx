// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PresenceTracker } from "@/components/members/PresenceTracker";
const mock = vi.hoisted(() => ({ rpc: vi.fn().mockResolvedValue({ error: null }), unsubscribe: vi.fn(), callback: null as null | ((event: string, session: unknown) => void) }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({
  rpc: mock.rpc,
  auth: { onAuthStateChange: (callback: typeof mock.callback) => {
    mock.callback = callback;
    return { data: { subscription: { unsubscribe: mock.unsubscribe } } };
  } },
}) }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); mock.rpc.mockClear(); });
it("records only authenticated visible visits and stops after signout/unmount", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const { unmount } = render(<><div data-perf-ready="true"/><PresenceTracker /></>);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(mock.rpc).not.toHaveBeenCalled();
  await act(async () => { mock.callback!("SIGNED_IN", { user: { id: "member" } }); await Promise.resolve(); });
  expect(mock.rpc).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("hidden");
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(mock.rpc).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(mock.rpc).toHaveBeenCalledTimes(2);
  await act(async () => { mock.callback!("SIGNED_OUT", null); await vi.advanceTimersByTimeAsync(60_000); });
  expect(mock.rpc).toHaveBeenCalledTimes(2);
  unmount();
  expect(mock.unsubscribe).toHaveBeenCalled();
});
