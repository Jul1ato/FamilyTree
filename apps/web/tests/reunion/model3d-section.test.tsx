// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { Model3dSection } from "@/components/tree/Model3dSection";
vi.mock("@/lib/i18n/context", () => ({ useT: () => (key: string) => key }));
vi.mock("@/components/tree/PersonDrawer", () => ({
  SectionHeader: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  btnPrimaryCls: "", btnSecondaryCls: "",
}));
const presence = { url: null, status: "none", error: null, stale: false, previewUrl: null, updatedAt: null };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("lets the user retry a failed presence lookup", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(response({ error: "query_failed" }, 500))
    .mockResolvedValueOnce(response(presence))
    .mockResolvedValue(response({ photos: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<Model3dSection treeId="tree" personId="person" />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "model3dRetry" }));
  expect(await screen.findByRole("button", { name: "model3dGenerate" })).toBeTruthy();
});
it.each([["forbidden", "model3dErrorForbidden"], ["unauthorized", "model3dErrorUnauthorized"]])(
  "explains a %s generation response", async (error, message) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/generate")) return response({ error }, error === "forbidden" ? 403 : 401);
      if (url.endsWith("/photos")) return response({ photos: [] });
      return response(presence);
    }));
    render(<Model3dSection treeId="tree" personId="person" />);
    fireEvent.click(await screen.findByRole("button", { name: "model3dGenerate" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(message));
  }
);
