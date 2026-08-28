// @vitest-environment jsdom
//
// "Oudere wijzigingen" used to be a `<Link>` to a `?before=…` URL. In
// production, App Router link navigation reset the page's scroll to the
// top, and Next's prefetch cache could alias the cursor URL onto the
// plain `/changes` entry — so the click both jumped to the top AND
// re-rendered page 1's rows. This pins the fix: clicking now fetches in
// place and appends, with no navigation involved at all — and, since
// 0073, that the current filter (including the period preset already
// resolved to a fixed `since` instant) travels with every load-more
// call unchanged.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow } from "@/lib/changes/types";
import { EMPTY_FILTER } from "@/lib/changes/filters";

// Real copy (not just keys) for the two sentence templates these rows hit
// — Sentence splices the actor/person nodes into `{actor}`/`{person}`
// tokens, so a row's name only ends up in the DOM if the template text
// actually carries those tokens.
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

// ChangesFeed always renders ChangesToolbar now, which reads the router
// to build filter URLs — none of these tests click into it, but jsdom
// has no App Router context to resolve the hooks against otherwise.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => "/t/11111111-1111-1111-1111-111111111111/changes",
}));

const loadOlderChanges = vi.fn();
vi.mock("@/app/t/[treeId]/changes/actions", () => ({ loadOlderChanges }));

const TREE = "11111111-1111-1111-1111-111111111111";

function row(id: string, name: string, createdAt: string): ChangeRow {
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
    created_at: createdAt,
  };
}

function fullFirstPage(): ChangeRow[] {
  return Array.from({ length: CHANGES_PAGE_SIZE }, (_, i) =>
    row(`initial-${i}`, `Initial ${i}`, `2026-08-10T00:00:${String(i).padStart(2, "0")}Z`)
  );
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

describe("ChangesFeed load-more", () => {
  afterEach(cleanup);

  it("appends older rows in place instead of replacing the ones on screen", async () => {
    loadOlderChanges.mockResolvedValue({
      ok: true,
      rows: [row("older-0", "Older Person", "2026-08-09T00:00:00Z")],
      deletedState: {},
      avatarUrls: {},
    });

    await renderFeed(fullFirstPage());
    expect(screen.getByText("Initial 0")).toBeTruthy();
    expect(screen.queryByText("Older Person")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /changesOlder/ }));

    await waitFor(() => expect(screen.getByText("Older Person")).toBeTruthy());
    // The regression this pins: the original rows must still be there,
    // not replaced by page 1 again.
    expect(screen.getByText("Initial 0")).toBeTruthy();
    expect(screen.getByText("Initial 49")).toBeTruthy();

    expect(loadOlderChanges).toHaveBeenCalledWith(
      TREE,
      { person: null, actor: null, category: null, q: null, since: null },
      "2026-08-10T00:00:49Z",
      "initial-49"
    );
  });

  it("shows the end-of-history cap once a short page comes back, and hides the button", async () => {
    loadOlderChanges.mockResolvedValue({
      ok: true,
      rows: [row("older-0", "Last One", "2026-08-01T00:00:00Z")],
      deletedState: {},
      avatarUrls: {},
    });

    await renderFeed(fullFirstPage());
    fireEvent.click(screen.getByRole("button", { name: /changesOlder/ }));

    await waitFor(() => expect(screen.getByText(/changesNoOlder/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: /changesOlder/ })).toBeNull();
  });

  it("does not show a load-more affordance for a first page shorter than a full page", async () => {
    await renderFeed([row("only-1", "Solo", "2026-08-10T00:00:00Z")]);
    expect(screen.queryByRole("button", { name: /changesOlder/ })).toBeNull();
    expect(screen.queryByText(/changesNoOlder/)).toBeNull();
  });

  it("keeps the button enabled and shows an error when the fetch fails", async () => {
    loadOlderChanges.mockResolvedValue({ ok: false, error: "unknown" });

    await renderFeed(fullFirstPage());
    fireEvent.click(screen.getByRole("button", { name: /changesOlder/ }));

    await waitFor(() => expect(screen.getByText(/changesLoadFailed/)).toBeTruthy());
    const button = screen.getByRole("button", { name: /changesOlder/ });
    expect((button as HTMLButtonElement).disabled).toBe(false);

    // A retry click must be possible, not stuck behind a dead pending flag.
    loadOlderChanges.mockResolvedValue({
      ok: true,
      rows: [row("older-0", "Recovered", "2026-08-09T00:00:00Z")],
      deletedState: {},
      avatarUrls: {},
    });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText("Recovered")).toBeTruthy());
  });

  it("forwards a resolved period window (`since`) unchanged on every load-more click", async () => {
    loadOlderChanges.mockResolvedValue({
      ok: true,
      rows: [row("older-0", "Older Person", "2026-08-09T00:00:00Z")],
      deletedState: {},
      avatarUrls: {},
    });
    const { ChangesFeed } = await import("@/app/t/[treeId]/changes/ChangesFeed");
    render(
      <ChangesFeed
        treeId={TREE}
        initialFilter={{ ...EMPTY_FILTER, range: "7d" }}
        initialSince="2026-08-03T00:00:00.000Z"
        canWrite={false}
        canSeeMedical={false}
        initialRows={fullFirstPage()}
        initialDeletedState={{}}
        initialAvatarUrls={{}}
        actors={[]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /changesOlder/ }));
    await waitFor(() => expect(loadOlderChanges).toHaveBeenCalled());

    expect(loadOlderChanges).toHaveBeenCalledWith(
      TREE,
      expect.objectContaining({ since: "2026-08-03T00:00:00.000Z" }),
      expect.any(String),
      expect.any(String)
    );
  });
});
