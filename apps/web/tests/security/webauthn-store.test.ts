import { describe, it, expect, vi, beforeEach } from "vitest";

// The queries themselves (0056), tested against a recording stand-in for
// the service client rather than through the actions that call them.
//
// These four are where a silent, security-relevant mistake fits: a
// missing predicate on a service-role write reaches rows the caller does
// not own, and an upsert with the wrong conflict behaviour destroys the
// proof a user just produced. None of it is visible from the action
// layer, which only sees "it returned true".

type Call = { method: string; args: unknown[] };

const calls: Call[] = [];
let result: { data: unknown; error: unknown } = { data: [], error: null };

/** Records every builder call and resolves like PostgREST would. */
function builder(): Record<string, unknown> {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "insert", "update", "delete", "upsert", "eq", "gt", "order", "single", "maybeSingle"]) {
    chain[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return chain;
    };
  }
  (chain as { then: unknown }).then = (
    resolve: (v: unknown) => unknown
  ) => Promise.resolve(result).then(resolve);
  return chain;
}

vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({
    from: (table: string) => {
      calls.push({ method: "from", args: [table] });
      return builder();
    },
  }),
}));

const filters = () =>
  calls.filter((c) => c.method === "eq" || c.method === "gt").map((c) => c.args[0]);

beforeEach(() => {
  calls.length = 0;
  result = { data: [], error: null };
});

describe("recordSessionVerification", () => {
  it("lets a real challenge overwrite whatever was there", async () => {
    const { recordSessionVerification } = await import("@/lib/webauthn/server");
    result = { data: null, error: null };
    await recordSessionVerification({
      sessionId: "s1",
      userId: "u1",
      method: "webauthn",
    });
    const upsert = calls.find((c) => c.method === "upsert");
    expect((upsert?.args[0] as { method: string }).method).toBe("webauthn");
    expect(upsert?.args[1]).toMatchObject({
      onConflict: "session_id",
      ignoreDuplicates: false,
    });
  });

  it("never lets an enrolment overwrite a real challenge", async () => {
    // The row holds one method. Upserting 'register' over a 'webauthn'
    // row would take the freshness a user earned by touching their key
    // and throw it away — so adding a BACKUP key would re-challenge them
    // minutes later, for having added more protection.
    const { recordSessionVerification } = await import("@/lib/webauthn/server");
    result = { data: null, error: null };
    await recordSessionVerification({
      sessionId: "s1",
      userId: "u1",
      method: "register",
    });
    expect(calls.find((c) => c.method === "upsert")?.args[1]).toMatchObject({
      onConflict: "session_id",
      ignoreDuplicates: true,
    });
  });
});

describe("deleteSessionVerification", () => {
  it("is scoped to the owner, not just the session", async () => {
    // The session id here comes from the cookie-local getSession(), which
    // is deliberately not signature-checked. Without the user predicate a
    // hand-written cookie naming someone else's session would delete
    // their verification and bounce them through the challenge.
    const { deleteSessionVerification } = await import("@/lib/webauthn/server");
    await deleteSessionVerification("s1", "u1");
    expect(calls.some((c) => c.method === "delete")).toBe(true);
    expect(filters()).toEqual(["session_id", "user_id"]);
  });
});

describe("consumeChallenge", () => {
  it("redeems on all four predicates plus expiry", async () => {
    // Drop any one of these and the nonce stops being a nonce: `kind`
    // is what stops a registration challenge being replayed into a
    // login, and `session_id` is what stops one sign-in completing
    // another's ceremony.
    const { consumeChallenge } = await import("@/lib/webauthn/server");
    result = { data: [{ challenge: "abc" }], error: null };
    const got = await consumeChallenge({
      id: "c1",
      userId: "u1",
      sessionId: "s1",
      kind: "authenticate",
    });
    expect(got).toBe("abc");
    expect(calls.some((c) => c.method === "delete")).toBe(true);
    expect(filters()).toEqual(["id", "user_id", "session_id", "kind", "expires_at"]);
  });

  it("returns nothing when the row was already spent", async () => {
    const { consumeChallenge } = await import("@/lib/webauthn/server");
    result = { data: [], error: null };
    expect(
      await consumeChallenge({
        id: "c1",
        userId: "u1",
        sessionId: "s1",
        kind: "authenticate",
      })
    ).toBeNull();
  });

  it("refuses to guess when the delete returns more than one row", async () => {
    const { consumeChallenge } = await import("@/lib/webauthn/server");
    result = { data: [{ challenge: "a" }, { challenge: "b" }], error: null };
    expect(
      await consumeChallenge({
        id: "c1",
        userId: "u1",
        sessionId: "s1",
        kind: "authenticate",
      })
    ).toBeNull();
  });
});

describe("deleteCredential", () => {
  it("can only ever remove a credential the caller owns", async () => {
    const { deleteCredential } = await import("@/lib/webauthn/server");
    result = { data: [{ id: "row1" }], error: null };
    expect(await deleteCredential("u1", "row1")).toBe(true);
    expect(filters()).toEqual(["id", "user_id"]);
  });

  it("reports failure when nothing matched", async () => {
    const { deleteCredential } = await import("@/lib/webauthn/server");
    result = { data: [], error: null };
    expect(await deleteCredential("u1", "someone-elses-row")).toBe(false);
  });
});

describe("storeChallenge", () => {
  it("clears the previous challenge of the same kind for this session", async () => {
    // Bounds the table: without it a signed-in password holder can mint
    // rows in a loop until the daily purge.
    const { storeChallenge } = await import("@/lib/webauthn/server");
    result = { data: { id: "c1" }, error: null };
    await storeChallenge({
      userId: "u1",
      sessionId: "s1",
      kind: "register",
      challenge: "abc",
    });
    expect(calls.some((c) => c.method === "delete")).toBe(true);
    expect(filters().slice(0, 3)).toEqual(["user_id", "session_id", "kind"]);
    expect(calls.some((c) => c.method === "insert")).toBe(true);
  });
});
