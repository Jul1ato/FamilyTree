import { describe, it, expect, vi, beforeEach } from "vitest";

// loadOlderChanges backs the History page's "Oudere wijzigingen" button.
// These pin: bad input never reaches the database, a membership RLS
// failure reads as "forbidden" rather than a generic error, and — the
// one silent-data-loss trap in this feature — the cursor timestamp
// reaches the RPC exactly as given, never round-tripped through
// `new Date().toISOString()`, which truncates Postgres's microsecond
// precision and would make a load-more silently skip rows.

const rpc = vi.fn();
const deletedPersonStates = vi.fn();

vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/changes/deleted-state", () => ({ deletedPersonStates }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc }),
}));

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const BEFORE_ID = "33333333-3333-3333-3333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  deletedPersonStates.mockResolvedValue({});
});

describe("loadOlderChanges", () => {
  it("rejects a bad tree id without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(
      "not-a-uuid",
      null,
      "2026-08-10T00:00:00Z",
      BEFORE_ID
    );
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a bad beforeId without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, null, "2026-08-10T00:00:00Z", "nope");
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a bad person filter without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, "nope", "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an unparsable cursor timestamp without touching the database", async () => {
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, null, "not-a-date", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "validation" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps a membership RLS failure to forbidden", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, null, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "forbidden" });
  });

  it("logs and reports unknown for any other database error", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection lost" } });
    const logger = (await import("@/lib/logger")).default;
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, null, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: false, error: "unknown" });
    expect(logger.error).toHaveBeenCalled();
  });

  it("passes the cursor timestamp through unmodified", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const microsecondCursor = "2026-08-10T12:34:56.123456+00:00";
    await loadOlderChanges(TREE, PERSON, microsecondCursor, BEFORE_ID);
    expect(rpc).toHaveBeenCalledWith(
      "list_tree_changes",
      expect.objectContaining({
        p_tree_id: TREE,
        p_person_id: PERSON,
        p_before_created: microsecondCursor,
        p_before_id: BEFORE_ID,
      })
    );
  });

  it("returns rows and deleted-state on success", async () => {
    const rows = [{ id: "row-1" }];
    rpc.mockResolvedValue({ data: rows, error: null });
    deletedPersonStates.mockResolvedValue({ "person-1": "trash" });
    const { loadOlderChanges } = await import("@/app/t/[treeId]/changes/actions");
    const result = await loadOlderChanges(TREE, null, "2026-08-10T00:00:00Z", BEFORE_ID);
    expect(result).toEqual({ ok: true, rows, deletedState: { "person-1": "trash" } });
  });
});
