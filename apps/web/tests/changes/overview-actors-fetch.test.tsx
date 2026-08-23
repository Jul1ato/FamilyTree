// @vitest-environment jsdom
//
// The whole point of ChangesOverview: actor/stats data is fetched once
// per tree, not once per filter navigation. Before this, "who has
// edited this tree" was refetched on every single toolbar interaction —
// a search debounce settling, a category chip, a period switch — even
// though it barely changes. This pins the fix: switching `filter` (the
// same thing every toolbar click does) must NOT trigger a second fetch,
// only a genuine change of tree does.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { EMPTY_FILTER } from "@/lib/changes/filters";

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
  useLocale: () => ({ locale: "en" }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => "/t/11111111-1111-1111-1111-111111111111/changes",
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const OTHER_TREE = "99999999-9999-9999-9999-999999999999";
const ACTOR = "55555555-5555-5555-5555-555555555555";

function baseProps(treeId: string, filter = EMPTY_FILTER) {
  return {
    treeId,
    filter,
    since: null,
    canWrite: false,
    canSeeMedical: false,
    initialRows: [],
    initialDeletedState: {},
    initialAvatarUrls: {},
  };
}

describe("ChangesOverview", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          actors: [
            { actor_id: ACTOR, actor_name: "Tjeerd", change_count: 4, last_at: "2026-08-20T10:00:00Z" },
          ],
        }),
      }))
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("fetches the actor list exactly once on mount", async () => {
    const { ChangesOverview } = await import("@/app/t/[treeId]/changes/ChangesOverview");
    render(<ChangesOverview {...baseProps(TREE)} />);

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(`/api/trees/${TREE}/changes/actors`);
    // The stat strip only renders once actors have arrived — confirms
    // the fetched data actually reached HeaderStats.
    await waitFor(() => expect(screen.getByText("changesStatTotal")).toBeTruthy());
  });

  it("does NOT refetch when only the filter changes — the regression this whole component exists to fix", async () => {
    const { ChangesOverview } = await import("@/app/t/[treeId]/changes/ChangesOverview");
    const { rerender } = render(<ChangesOverview {...baseProps(TREE)} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    rerender(<ChangesOverview {...baseProps(TREE, { ...EMPTY_FILTER, q: "jan" })} />);
    rerender(<ChangesOverview {...baseProps(TREE, { ...EMPTY_FILTER, category: "relations" })} />);
    rerender(<ChangesOverview {...baseProps(TREE, { ...EMPTY_FILTER, actor: ACTOR })} />);

    // Give any errant effect a tick to fire before asserting it didn't.
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does refetch when the tree itself changes", async () => {
    const { ChangesOverview } = await import("@/app/t/[treeId]/changes/ChangesOverview");
    const { rerender } = render(<ChangesOverview {...baseProps(TREE)} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    rerender(<ChangesOverview {...baseProps(OTHER_TREE)} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch).toHaveBeenLastCalledWith(`/api/trees/${OTHER_TREE}/changes/actors`);
  });

  it("degrades silently (no crash, no stat strip) when the fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    );
    const { ChangesOverview } = await import("@/app/t/[treeId]/changes/ChangesOverview");
    render(<ChangesOverview {...baseProps(TREE)} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("changesStatTotal")).toBeNull();
  });
});
