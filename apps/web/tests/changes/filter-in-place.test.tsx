// @vitest-environment jsdom
//
// Applying a filter used to be a router navigation: it re-rendered the
// whole page server-side and remounted the feed and the toolbar with it,
// with no pending state anywhere, so a chip click did visibly nothing
// until the round trip came back. The feed now fetches the new view in
// place. What has to hold:
//
//   * a filter change asks for page 1 of the NEW filter (null cursor)
//     and REPLACES the rows rather than appending to them,
//   * the URL still tracks the view, so a reload or a shared link
//     reproduces it — pushState for a chip (Back undoes it), replaceState
//     for the search box (which fires as you type),
//   * out-of-order answers can't overwrite a newer one,
//   * Back re-reads the URL and refetches rather than stranding the feed
//     on a filter the address bar no longer shows.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import type { ChangeRow } from "@/lib/changes/types";
import { EMPTY_FILTER } from "@/lib/changes/filters";

const REAL_TEMPLATES: Record<string, string> = {
  changesPersonUpdate: "{actor} updated {person}",
};

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) => {
    if (vars) return `${key}:${JSON.stringify(vars)}`;
    return REAL_TEMPLATES[key] ?? key;
  },
  useLocale: () => ({ locale: "en" }),
}));

const loadOlderChanges = vi.fn();
vi.mock("@/app/t/[treeId]/changes/actions", () => ({ loadOlderChanges }));

const TREE = "11111111-1111-1111-1111-111111111111";
const PATH = `/t/${TREE}/changes`;

function row(id: string, name: string): ChangeRow {
  return {
    id,
    actor_id: null,
    actor_name: "Tester",
    is_self: false,
    entity_type: "person",
    entity_id: null,
    person_id: null,
    person_name: name,
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    created_at: "2026-08-10T00:00:00Z",
  };
}

function answer(rows: ChangeRow[]) {
  return { ok: true, rows, deletedState: {}, avatarUrls: {} };
}

async function renderFeed(rows: ChangeRow[]) {
  const { ChangesFeed } = await import("@/app/t/[treeId]/changes/ChangesFeed");
  render(
    <ChangesFeed
      treeId={TREE}
      initialFilter={EMPTY_FILTER}
      initialSince={null}
      canWrite={false}
      canSeeMedical={false}
      initialRows={rows}
      initialDeletedState={{}}
      initialAvatarUrls={{}}
      actors={[]}
    />
  );
}

describe("ChangesFeed filtering in place", () => {
  beforeEach(() => {
    loadOlderChanges.mockReset();
    window.history.replaceState(null, "", PATH);
  });
  afterEach(cleanup);

  it("fetches page 1 of the new filter and replaces the rows on screen", async () => {
    loadOlderChanges.mockResolvedValue(answer([row("r-new", "Filtered Person")]));
    await renderFeed([row("r-old", "Original Person")]);

    fireEvent.click(screen.getByRole("radio", { name: "changesCatRelations" }));

    await waitFor(() => expect(screen.getByText(/Filtered Person/)).toBeTruthy());
    // Replaced, not appended: the old rows answered a different question.
    expect(screen.queryByText(/Original Person/)).toBeNull();

    // Null cursor — this is a first page, not a continuation.
    expect(loadOlderChanges).toHaveBeenCalledWith(
      TREE,
      expect.objectContaining({ category: "relations" }),
      null,
      null
    );
  });

  it("writes the filter to the URL without navigating, so a reload reproduces it", async () => {
    loadOlderChanges.mockResolvedValue(answer([]));
    await renderFeed([row("r-old", "Original Person")]);

    fireEvent.click(screen.getByRole("radio", { name: "changesCatPhotos" }));

    await waitFor(() => expect(window.location.search).toBe("?category=photos"));
    expect(window.location.pathname).toBe(PATH);
  });

  it("a chip adds a history entry so Back can undo it; the search box does not", async () => {
    loadOlderChanges.mockResolvedValue(answer([]));
    await renderFeed([]);
    const before = window.history.length;

    fireEvent.click(screen.getByRole("radio", { name: "changesCatPhotos" }));
    await waitFor(() => expect(window.location.search).toBe("?category=photos"));
    expect(window.history.length).toBe(before + 1);

    vi.useFakeTimers();
    const input = screen.getByLabelText("changesSearchLabel");
    fireEvent.change(input, { target: { value: "Jan" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    vi.useRealTimers();

    await waitFor(() => expect(window.location.search).toContain("q=Jan"));
    // Still one entry: the search replaced rather than pushed.
    expect(window.history.length).toBe(before + 1);
  });

  it("a slow earlier answer cannot overwrite the newer filter's rows", async () => {
    let releaseFirst: ((v: unknown) => void) | null = null;
    loadOlderChanges
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve;
          })
      )
      .mockResolvedValueOnce(answer([row("r-second", "Second Answer")]));

    await renderFeed([]);

    fireEvent.click(screen.getByRole("radio", { name: "changesCatPhotos" }));
    fireEvent.click(screen.getByRole("radio", { name: "changesCatRelations" }));

    await waitFor(() => expect(screen.getByText(/Second Answer/)).toBeTruthy());

    // The first request finally lands, carrying the stale answer.
    await act(async () => {
      releaseFirst?.(answer([row("r-first", "Stale Answer")]));
    });

    expect(screen.queryByText(/Stale Answer/)).toBeNull();
    expect(screen.getByText(/Second Answer/)).toBeTruthy();
  });

  it("Back re-reads the URL and refetches that filter", async () => {
    loadOlderChanges.mockResolvedValue(answer([]));
    await renderFeed([]);

    fireEvent.click(screen.getByRole("radio", { name: "changesCatPhotos" }));
    await waitFor(() => expect(window.location.search).toBe("?category=photos"));

    loadOlderChanges.mockClear();
    loadOlderChanges.mockResolvedValue(answer([row("r-back", "Back Again")]));

    // jsdom does not run the history stack for us: put the URL back the
    // way a Back press would, then fire the event it would fire.
    window.history.replaceState(null, "", PATH);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    await waitFor(() => expect(loadOlderChanges).toHaveBeenCalled());
    expect(loadOlderChanges).toHaveBeenCalledWith(
      TREE,
      expect.objectContaining({ category: null }),
      null,
      null
    );
  });
});
