import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ResolvedChangesFilter } from "@/lib/changes/filters";

// loadOlderChanges backs the History page's "Oudere wijzigingen" button.
// These pin: bad input never reaches the database, a membership RLS
// failure reads as "forbidden" rather than a generic error, and — the
// one silent-data-loss trap in this feature — the cursor timestamp
// reaches the RPC exactly as given, never round-tripped through
// `new Date().toISOString()`, which truncates Postgres's microsecond
// precision and would make a load-more silently skip rows.
//
// Since 0073, `filter` is a second boundary worth the same suspicion:
// the toolbar's own JavaScript only ever produces well-formed values,
// but a server action doesn't require that JavaScript to have run to
// be reached, so every field is re-validated and a malformed one is
// rejected rather than silently dropped.

const rpc = vi.fn();
const deletedPersonStates = vi.fn();
const personAvatarUrls = vi.fn();

vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/changes/deleted-state", () => ({ deletedPersonStates }));
vi.mock("@/lib/changes/person-avatars", () => ({ personAvatarUrls }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc }),
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const ACTOR = "55555555-5555-5555-5555-555555555555";
const BEFORE_ID = "33333333-3333-3333-3333-333333333333";

const emptyFilter: ResolvedChangesFilter = {
  person: null,
  actor: null,
  category: null,
  q: null,
  since: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  deletedPersonStates.mockResolvedValue({});
  personAvatarUrls.mockResolvedValue({});
});

describe("loadOlderChanges", () => {
  it("rejects a bad tree id without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      "not-a-uuid",
      emptyFilter,
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a bad beforeId without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, emptyFilter, "2026-08-10T00:00:00Z", "nope");
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an unparsable cursor timestamp without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, emptyFilter, "not-a-date", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a bad person filter without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      TREE,
      { ...emptyFilter, person: "nope" },
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a bad actor filter without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      TREE,
      { ...emptyFilter, actor: "nope" },
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an unknown category without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      TREE,
      // @ts-expect-error deliberately malformed — a hand-built request body
      { ...emptyFilter, category: "not-a-category" },
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an unparsable `since` without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      TREE,
      { ...emptyFilter, since: "not-a-date" },
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps a membership RLS failure to forbidden", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, emptyFilter, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "forbidden" });
  });

  it("logs and reports unknown for any other database error", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection lost" } });
    const logger = (await import("@/lib/logger")).default;
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, emptyFilter, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "unknown" });
    expect(logger.error).toHaveBeenCalled();
  });

  it("passes the cursor timestamp through unmodified, alongside every filter param", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const microsecondCursor = "2026-08-10T12:34:56.123456+00:00";
    await loadOlderChanges(
      TREE,
      { person: PERSON, actor: ACTOR, category: "relations", q: "  Jansen  ", since: "2026-08-01T00:00:00Z" },
      microsecondCursor,
      BEFORE_ID
    );
    expect(rpc).toHaveBeenCalledWith(
      "list_tree_changes",
      expect.objectContaining({
        p_tree_id: TREE,
        p_person_id: PERSON,
        p_before_created: microsecondCursor,
        p_before_id: BEFORE_ID,
        p_actor: ACTOR,
        p_kinds: ["relation"],
        p_from: "2026-08-01T00:00:00Z",
        // Re-trimmed server-side — the toolbar already trims, but this
        // action must not trust that it always will.
        p_q: "Jansen",
      })
    );
  });

  it("maps a category with no filter to a null p_kinds, not an empty array", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    await loadOlderChanges(TREE, emptyFilter, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(rpc).toHaveBeenCalledWith(
      "list_tree_changes",
      expect.objectContaining({ p_kinds: null, p_actor: null, p_from: null, p_q: null })
    );
  });

  it("returns rows, deleted-state and avatar urls on success", async () => {
    const rows = [{ id: "row-1" }];
    rpc.mockResolvedValue({ data: rows, error: null });
    deletedPersonStates.mockResolvedValue({ "person-1": "trash" });
    personAvatarUrls.mockResolvedValue({ "person-1": "/api/avatars/foo.jpg" });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, emptyFilter, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({
      ok: true,
      rows,
      deletedState: { "person-1": "trash" },
      avatarUrls: { "person-1": "/api/avatars/foo.jpg" },
    });
  });
});
