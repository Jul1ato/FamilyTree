// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { MembershipRefresh } from "@/components/members/MembershipRefresh";
const mock = vi.hoisted(() => ({ refresh: vi.fn(), read: vi.fn() }));
const router = { refresh: mock.refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => {
  const query = { select: () => query, eq: () => query, maybeSingle: mock.read };
  return { from: () => query };
} }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mock.read.mockResolvedValue({ data: { role: "editor" }, error: null });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("refreshes a visible tab on demotion, but not on unchanged membership", async () => {
  render(<MembershipRefresh treeId="tree" userId="user" role="editor" />);
  await act(async () => {});
  expect(mock.refresh).not.toHaveBeenCalled();
  mock.read.mockResolvedValue({ data: { role: "viewer" }, error: null });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(mock.refresh).toHaveBeenCalledTimes(1);
});
it("checks on focus and refreshes when membership has been removed", async () => {
  render(<MembershipRefresh treeId="tree" userId="user" role="editor" />);
  await act(async () => {});
  mock.read.mockResolvedValue({ data: null, error: null });
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mock.refresh).toHaveBeenCalledTimes(1);
});
it("does not treat a network failure as revocation and stops after unmount", async () => {
  mock.read.mockResolvedValue({ data: null, error: { message: "offline" } });
  const { unmount } = render(<MembershipRefresh treeId="tree" userId="user" role="editor" />);
  await act(async () => {});
  expect(mock.refresh).not.toHaveBeenCalled();
  unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); window.dispatchEvent(new Event("focus")); });
  expect(mock.read).toHaveBeenCalledTimes(1);
});
