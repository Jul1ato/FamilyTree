// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PersonPageShare } from "@/components/tree/PersonPageShare";
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function openShare() {
  render(<PersonPageShare treeId="tree-1" personId="person-2" />);
  fireEvent.click(screen.getByRole("button", { name: "personSharePage" }));
}
it("copies a private person URL and explains that membership is required", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  openShare();
  expect(screen.getByText("personShareAccess")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "personCopyLink" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("shareBranchCopied"));
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/t/tree-1/persons/person-2`);
  const email = screen.getByRole("link", { name: "shareEmailSend" }).getAttribute("href")!;
  expect(decodeURIComponent(email)).toContain("/t/tree-1/persons/person-2");
  expect(email).not.toContain("/share/");
});
it("keeps the link available for manual copying if clipboard access fails", async () => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
  openShare();
  fireEvent.click(screen.getByRole("button", { name: "personCopyLink" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("personShareFallback"));
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toContain("/persons/person-2");
});
it("shares through the device and treats cancellation as normal", async () => {
  const share = vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError"));
  Object.defineProperty(navigator, "share", { configurable: true, value: share });
  openShare();
  fireEvent.click(screen.getByRole("button", { name: "personShareVia" }));
  await waitFor(() => expect(share).toHaveBeenCalledWith({ title: "personSharePage", url: `${window.location.origin}/t/tree-1/persons/person-2` }));
  expect(screen.queryByText("personShareFallback")).toBeNull();
});
