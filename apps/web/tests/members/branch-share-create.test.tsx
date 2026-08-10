// @vitest-environment jsdom
//
// The members page's "Link (no account needed)" pane used to refetch
// the full multi-thousand-person payload uncached on every mount,
// which is what made it slow to open. It should behave like the tree
// viewer's own loader: paint instantly from the IndexedDB cache
// (lib/tree/cache.ts) when one exists, then revalidate against
// ?since={version} in the background — a 204 means nothing changed, a
// 200 means adopt the fresh payload and re-seed the cache.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";

const loadTreePayload = vi.fn();
const saveTreePayload = vi.fn();

vi.mock("@/lib/tree/cache", () => ({
  loadTreePayload: (...args: unknown[]) => loadTreePayload(...args),
  saveTreePayload: (...args: unknown[]) => saveTreePayload(...args),
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
}));
// The form itself is covered elsewhere (branch-share-form.test.tsx) —
// here only the number of persons it received matters, to prove which
// payload (cached vs. revalidated vs. freshly fetched) reached it.
vi.mock("@/components/share/BranchShareForm", () => ({
  BranchShareForm: ({ persons }: { persons: unknown[] }) => (
    <div data-testid="form">persons:{persons.length}</div>
  ),
}));

function person(id: string): TreePerson {
  return {
    id,
    name: id,
    gender: "X",
    nickname: "",
    firstName: id,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function buildPayload(count: number): TreePayload {
  return {
    persons: Array.from({ length: count }, (_, i) => person(`p${i}`)),
    relations: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BranchShareCreate cache read-through", () => {
  it("paints instantly from a cached payload and revalidates in the background", async () => {
    loadTreePayload.mockResolvedValue({ payload: buildPayload(1), version: "v1" });
    const fetchMock = vi.fn(async (url: string) => {
      expect(String(url)).toContain("since=v1");
      return { ok: true, status: 204, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { BranchShareCreate } = await import("@/app/t/[treeId]/members/BranchShareCreate");
    render(<BranchShareCreate treeId="t1" />);

    await waitFor(() => expect(screen.getByTestId("form").textContent).toBe("persons:1"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // A 204 means nothing changed — the cached payload is never replaced
    // and never re-saved.
    expect(saveTreePayload).not.toHaveBeenCalled();
  });

  it("adopts a revalidated payload and re-saves the cache when the server has something newer", async () => {
    loadTreePayload.mockResolvedValue({ payload: buildPayload(1), version: "v1" });
    const fresh = buildPayload(3);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ payload: fresh, version: "v2" }) }))
    );

    const { BranchShareCreate } = await import("@/app/t/[treeId]/members/BranchShareCreate");
    render(<BranchShareCreate treeId="t1" />);

    // The revalidated payload (3 persons) replaces the cached one (1
    // person) — the cache-paint step itself is covered by the previous
    // test; the mocked fetch here resolves too fast to reliably observe
    // the intermediate state without an artificial delay.
    await waitFor(() => expect(screen.getByTestId("form").textContent).toBe("persons:3"));
    expect(saveTreePayload).toHaveBeenCalledWith("t1", fresh, "v2");
  });

  it("falls back to a full fetch on a cache miss, then seeds the cache for next time", async () => {
    loadTreePayload.mockResolvedValue(null);
    const fresh = buildPayload(2);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ payload: fresh, version: "v9" }) }))
    );

    const { BranchShareCreate } = await import("@/app/t/[treeId]/members/BranchShareCreate");
    render(<BranchShareCreate treeId="t1" />);

    expect(screen.getByText("shareBranchPersonsLoading")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("form").textContent).toBe("persons:2"));
    expect(saveTreePayload).toHaveBeenCalledWith("t1", fresh, "v9");
  });

  it("shows the retry affordance when both the cache and the network come up empty", async () => {
    loadTreePayload.mockResolvedValue(null);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));

    const { BranchShareCreate } = await import("@/app/t/[treeId]/members/BranchShareCreate");
    render(<BranchShareCreate treeId="t1" />);

    await waitFor(() =>
      expect(screen.getByText("shareBranchPersonsLoadFailed")).toBeTruthy()
    );
  });
});
