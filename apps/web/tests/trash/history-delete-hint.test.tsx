// @vitest-environment jsdom
//
// History must not promise a trash entry it hasn't checked exists.
//
// Every person-delete row carried "Find it in the trash →" unconditionally,
// which made history and the bin disagree in two ways: after an owner
// purges an entry, and — the case that surfaced this — when a delete
// committed but its snapshot never survived. Both left the reader clicking
// through to an empty bin looking for someone who cannot be restored.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { ChangeRow, DeletedPersonState } from "@/lib/changes/types";

vi.mock("@/lib/i18n/context", () => ({
  // Keys, not copy — the assertions are about which hint appears.
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
  useLocale: () => ({ locale: "en" }),
}));
vi.mock("../../app/t/[treeId]/changes/RevertButton", () => ({
  RevertButton: () => null,
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";

const deleteRow: ChangeRow = {
  id: "44444444-4444-4444-4444-444444444444",
  actor_id: null,
  actor_name: "Tester",
  is_self: false,
  entity_type: "person",
  entity_id: PERSON,
  person_id: PERSON,
  person_name: "Romeijn Jack van Beek",
  related_person_id: null,
  related_person_name: null,
  entity_label: null,
  action: "delete",
  changes: null,
  is_sensitive: false,
  created_at: "2026-08-05T15:58:36.587Z",
};

async function renderFeed(state: DeletedPersonState | undefined) {
  const { ChangesList } = await import("@/app/t/[treeId]/changes/ChangesList");
  render(
    <ChangesList
      treeId={TREE}
      rows={[deleteRow]}
      personId={null}
      activeActor={null}
      canWrite
      deletedState={state ? { [PERSON]: state } : {}}
      avatarUrls={{}}
      hasActiveFilters={false}
    />
  );
}

describe("history hint for a deleted person", () => {
  afterEach(cleanup);

  it("links to the trash when the entry is really there", async () => {
    await renderFeed("trash");
    const link = screen.getByRole("link", { name: /changesDeletedRestoreHint/ });
    expect(link.getAttribute("href")).toBe(`/t/${TREE}/trash`);
  });

  it("says permanently deleted, with no trash link, when nothing is left", async () => {
    await renderFeed("gone");
    expect(screen.getByText(/changesDeletedPermanently/)).toBeTruthy();
    expect(screen.queryByText(/changesDeletedRestoreHint/)).toBeNull();
  });

  it("points at the person again once they have been restored", async () => {
    await renderFeed("restored");
    const link = screen.getByRole("link", { name: /changesDeletedRestored/ });
    expect(link.getAttribute("href")).toBe(`/t/${TREE}/tree-v6/${PERSON}`);
    expect(screen.queryByText(/changesDeletedRestoreHint/)).toBeNull();
  });

  it("stays silent rather than guessing when the lookup failed", async () => {
    await renderFeed(undefined);
    expect(screen.queryByText(/changesDeletedRestoreHint/)).toBeNull();
    expect(screen.queryByText(/changesDeletedPermanently/)).toBeNull();
  });
});
