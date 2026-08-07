// deletePerson must never destroy the only copy of a person.
//
// The snapshot it writes to `deletion_audit` before firing the DELETE is
// the entire trash bin: no row there means the person is unrecoverable.
// The action rolls that snapshot back when the delete looks like it
// failed — and "looks like it failed" used to include the case where the
// delete had in fact committed and only its acknowledgement was lost
// (`count: null` from a missing Content-Range header, a socket that died
// after the statement ran). That combination deletes a person and leaves
// nothing in the trash, which is how one of two people deleted in a row
// vanished from production with no way back.
//
// These tests pin the rule: the snapshot may only be rolled back when
// the person is verifiably STILL IN THE TREE.

import { describe, it, expect, vi, beforeEach } from "vitest";

type Res = { data?: unknown; error?: unknown; count?: number | null };

interface Recorded {
  client: "user" | "service";
  table: string;
  op: string;
}

const state = vi.hoisted(() => ({
  calls: [] as Recorded[],
  script: {} as Record<string, Res[]>,
}));

/**
 * A PostgREST-shaped stub: every builder method returns the builder, and
 * awaiting it pops the next scripted result for `client:table:op`. The
 * result is taken at await time, so `calls` records the real execution
 * order rather than the order the chains were constructed in.
 */
function makeClient(client: "user" | "service") {
  const from = (table: string) => {
    const build = (op: string) => {
      const b: Record<string, unknown> = {};
      const passthrough = [
        "select",
        "eq",
        "is",
        "neq",
        "or",
        "order",
        "range",
        "limit",
        "single",
        "maybeSingle",
      ];
      for (const m of passthrough) b[m] = () => b;
      b.then = (onOk: (v: Res) => unknown, onErr?: (e: unknown) => unknown) => {
        state.calls.push({ client, table, op });
        const queue = state.script[`${client}:${table}:${op}`];
        const res: Res = queue?.length
          ? queue.shift()!
          : { data: null, error: null, count: null };
        return Promise.resolve({
          data: res.data ?? null,
          error: res.error ?? null,
          count: res.count ?? null,
        }).then(onOk, onErr);
      };
      return b;
    };
    return {
      select: () => build("select"),
      insert: () => build("insert"),
      update: () => build("update"),
      delete: () => build("delete"),
    };
  };
  return { from };
}

const userClient = makeClient("user");
const serviceClient = makeClient("service");

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ratelimit", () => ({
  photoUploadRateLimit: null,
  medicalDocUploadRateLimit: null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => userClient,
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => serviceClient,
}));

const { deletePerson } = await import("@/app/t/[treeId]/tree/[personId]/actions");

const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const AUDIT = "33333333-3333-3333-3333-333333333333";

/** Everything up to the persons DELETE, on the happy path. */
function scriptPreamble() {
  state.script = {
    "user:persons:select": [{ data: { id: PERSON, name: "Romeijn Jack van Beek" } }],
    "user:relations:select": [{ data: [] }],
    "user:person_photos:select": [{ data: [] }],
    "user:deletion_audit:insert": [{ data: { id: AUDIT } }],
    "service:medical_conditions:select": [{ data: [] }],
    "service:medical_documents:select": [{ data: [] }],
  };
}

/** Did the action roll its snapshot back? */
function rolledBack() {
  return state.calls.some(
    (c) => c.client === "service" && c.table === "deletion_audit" && c.op === "delete"
  );
}

describe("deletePerson snapshot rollback", () => {
  beforeEach(() => {
    state.calls = [];
    scriptPreamble();
  });

  it("keeps the trash entry when the delete succeeded but reported no count", async () => {
    // The production failure: DELETE committed, response carried no
    // Content-Range, supabase-js reports count null and zero rows.
    state.script["user:persons:delete"] = [{ data: [], error: null, count: null }];
    // Re-read: the person really is gone.
    state.script["user:persons:select"].push({ data: null });
    // No competing trash entry.
    state.script["user:deletion_audit:select"] = [{ data: null }];

    const result = await deletePerson(TREE, PERSON);

    expect(result.ok).toBe(true);
    expect(rolledBack()).toBe(false);
  });

  it("keeps the trash entry when the delete errored but the person is gone anyway", async () => {
    state.script["user:persons:delete"] = [
      { data: null, error: { message: "fetch failed" }, count: null },
    ];
    state.script["user:persons:select"].push({ data: null });
    state.script["user:deletion_audit:select"] = [{ data: null }];

    const result = await deletePerson(TREE, PERSON);

    expect(result.ok).toBe(true);
    expect(rolledBack()).toBe(false);
  });

  it("rolls the trash entry back when the person really is still in the tree", async () => {
    // RLS filtered the DELETE (a viewer): no error, no rows, and the
    // person is still readable. Nothing was deleted, so the snapshot is
    // noise and must go.
    state.script["user:persons:delete"] = [{ data: [], error: null, count: 0 }];
    state.script["user:persons:select"].push({ data: { id: PERSON } });

    const result = await deletePerson(TREE, PERSON);

    expect(result).toMatchObject({ ok: false, error: "forbidden" });
    expect(rolledBack()).toBe(true);
  });

  it("keeps the trash entry when it cannot find out whether the person survived", async () => {
    state.script["user:persons:delete"] = [{ data: [], error: null, count: null }];
    state.script["user:persons:select"].push({
      data: null,
      error: { message: "connection reset" },
    });

    const result = await deletePerson(TREE, PERSON);

    expect(result.ok).toBe(false);
    expect(rolledBack()).toBe(false);
  });

  it("drops its snapshot only when a concurrent delete already saved one", async () => {
    state.script["user:persons:delete"] = [{ data: [], error: null, count: 0 }];
    state.script["user:persons:select"].push({ data: null });
    state.script["user:deletion_audit:select"] = [{ data: { id: "other-entry" } }];

    const result = await deletePerson(TREE, PERSON);

    expect(result).toMatchObject({ ok: false, error: "not_found" });
    expect(rolledBack()).toBe(true);
  });

  it("leaves the snapshot alone on an ordinary successful delete", async () => {
    state.script["user:persons:delete"] = [{ data: [{ id: PERSON }], error: null, count: 1 }];

    const result = await deletePerson(TREE, PERSON);

    expect(result.ok).toBe(true);
    expect(rolledBack()).toBe(false);
    // No re-read needed when the delete confirmed itself.
    expect(
      state.calls.filter((c) => c.table === "persons" && c.op === "select")
    ).toHaveLength(1);
  });
});
