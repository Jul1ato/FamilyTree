// @vitest-environment jsdom
//
// The day headings and the filter bar are both sticky inside the tree
// layout's scroll pane, and the bar sits on the higher z-index. A
// heading pinned at `top: 0` therefore scrolls in *behind* the bar and
// is never seen — the feed just loses its dates as you scroll. The bar
// measures itself and hands its height down; this pins that the heading
// actually uses it.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { ChangeRow } from "@/lib/changes/types";

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
  useLocale: () => ({ locale: "en" }),
}));
vi.mock("../../app/t/[treeId]/changes/RevertButton", () => ({
  RevertButton: () => null,
}));

const TREE = "11111111-1111-1111-1111-111111111111";

const row: ChangeRow = {
  id: "44444444-4444-4444-4444-444444444444",
  actor_id: null,
  actor_name: "Tester",
  is_self: false,
  entity_type: "person",
  entity_id: null,
  person_id: null,
  person_name: "Jan de Groot",
  related_person_id: null,
  related_person_name: null,
  entity_label: null,
  action: "update",
  changes: null,
  is_sensitive: false,
  created_at: "2026-08-20T10:00:00Z",
};

async function renderList(stickyOffset?: number) {
  const { ChangesList } = await import("@/app/t/[treeId]/changes/ChangesList");
  render(
    <ChangesList
      treeId={TREE}
      rows={[row]}
      personId={null}
      activeActor={null}
      canWrite={false}
      deletedState={{}}
      avatarUrls={{}}
      hasActiveFilters={false}
      stickyOffset={stickyOffset}
    />
  );
  // The heading is the section's accessible label.
  return document.querySelector("h3") as HTMLElement;
}

describe("day heading sticky offset", () => {
  afterEach(cleanup);

  it("pins the heading below the filter bar, not underneath it", async () => {
    const heading = await renderList(88);
    expect(heading.style.top).toBe("88px");
  });

  it("falls back to the top of the pane when no height has been measured yet", async () => {
    // Server render and the first client pass both land here, which is
    // what keeps the two in agreement through hydration.
    const heading = await renderList(undefined);
    expect(heading.style.top).toBe("0px");
  });

  it("does not carry a top-0 utility that would beat the measured value", async () => {
    const heading = await renderList(88);
    expect(heading.className).toContain("sticky");
    expect(heading.className).not.toContain("top-0");
  });
});
