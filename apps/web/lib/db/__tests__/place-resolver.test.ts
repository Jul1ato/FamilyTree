import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  findPlaceIdByName,
  resolvePlace,
  resolveOrCreatePlace,
} from "../place-resolver";

vi.mock("@/lib/logger", () => ({
  default: { error: () => {}, warn: () => {}, info: () => {} },
}));

const TREE = "11111111-1111-1111-1111-111111111111";

type Row = { id: string; name: string };
type Reply = { data: unknown; error: { message: string; code?: string } | null };

/**
 * A stand-in for the PostgREST query builder: every filter method returns
 * `this`, and the chain resolves to whatever the scripted handler returns.
 * We record each chain so a test can assert on the query that was actually
 * built — the ordering and the escaping are the whole point of this module.
 */
function fakeDb(handlers: {
  select?: (q: Query) => Reply;
  insert?: (values: Record<string, unknown>) => Reply;
}) {
  const queries: Query[] = [];

  const client = {
    from(table: string) {
      const q: Query = { table, filters: {}, orders: [], limit: null, mode: "select" };
      queries.push(q);

      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          q.filters[col] = val;
          return builder;
        },
        ilike: (col: string, val: string) => {
          q.ilike = val;
          return builder;
        },
        order: (col: string, opts?: { ascending?: boolean }) => {
          q.orders.push(`${col}.${opts?.ascending === false ? "desc" : "asc"}`);
          return builder;
        },
        limit: (n: number) => {
          q.limit = n;
          return builder;
        },
        insert: (values: Record<string, unknown>) => {
          q.mode = "insert";
          q.values = values;
          return builder;
        },
        maybeSingle: () => Promise.resolve(reply(q)),
        single: () => Promise.resolve(reply(q)),
        // An un-terminated chain (the ilike candidate query) is awaited directly.
        then: (res: (v: Reply) => unknown) => Promise.resolve(reply(q)).then(res),
      };
      return builder;
    },
  };

  function reply(q: Query): Reply {
    if (q.mode === "insert") {
      return handlers.insert?.(q.values ?? {}) ?? { data: null, error: null };
    }
    return handlers.select?.(q) ?? { data: null, error: null };
  }

  return { db: client as unknown as SupabaseClient, queries };
}

type Query = {
  table: string;
  filters: Record<string, unknown>;
  ilike?: string;
  orders: string[];
  limit: number | null;
  mode: "select" | "insert";
  values?: Record<string, unknown>;
};

const ok = (data: unknown): Reply => ({ data, error: null });
const fail = (message: string, code?: string): Reply => ({
  data: null,
  error: { message, code },
});

describe("findPlaceIdByName", () => {
  it("matches on the exact name without using a pattern at all", async () => {
    const { db, queries } = fakeDb({
      select: (q) => (q.filters.name === "Schiedam\\" ? ok({ id: "p1" }) : ok(null)),
    });

    const res = await findPlaceIdByName(db, TREE, "Schiedam\\");

    expect(res).toEqual({ ok: true, id: "p1" });
    // Exactly one query: the eq probe. No ilike was needed, which is what
    // keeps names carrying LIKE metacharacters resolvable at all.
    expect(queries).toHaveLength(1);
    expect(queries[0].ilike).toBeUndefined();
    expect(queries[0].filters.tree_id).toBe(TREE);
  });

  it("orders by (created_at, id) so a shared import timestamp still picks one row", async () => {
    const { db, queries } = fakeDb({ select: () => ok({ id: "p1" }) });
    await findPlaceIdByName(db, TREE, "Amsterdam");
    expect(queries[0].orders).toEqual(["created_at.asc", "id.asc"]);
    expect(queries[0].limit).toBe(1);
  });

  it("falls back to an ESCAPED ilike for a different casing", async () => {
    const rows: Row[] = [{ id: "p9", name: "Amsterdam" }];
    const { db, queries } = fakeDb({
      select: (q) => (q.ilike ? ok(rows) : ok(null)),
    });

    const res = await findPlaceIdByName(db, TREE, "amsterdam");

    expect(res).toEqual({ ok: true, id: "p9" });
    expect(queries[1].ilike).toBe("amsterdam");
  });

  it("escapes LIKE metacharacters in the fallback pattern", async () => {
    const { db, queries } = fakeDb({ select: (q) => (q.ilike ? ok([]) : ok(null)) });
    await findPlaceIdByName(db, TREE, "Bergen_op_Zoom");
    expect(queries[1].ilike).toBe("Bergen\\_op\\_Zoom");
  });

  it("rejects an ilike row that only matched because of a wildcard", async () => {
    // The unescaped pattern would have matched this; the JS confirmation
    // is what stops the person being attached to the wrong town.
    const { db } = fakeDb({
      select: (q) => (q.ilike ? ok([{ id: "wrong", name: "AmsterdamXNoord" }]) : ok(null)),
    });

    const res = await findPlaceIdByName(db, TREE, "Amsterdam_Noord");

    expect(res).toEqual({ ok: true, id: null });
  });

  it("skips the ilike entirely for a name containing `*`", async () => {
    // PostgREST rewrites * to % without honouring the escape, so the
    // query could only ever match some other row.
    const { db, queries } = fakeDb({ select: () => ok(null) });

    const res = await findPlaceIdByName(db, TREE, "De Ster*");

    expect(res).toEqual({ ok: true, id: null });
    expect(queries.every((q) => q.ilike === undefined)).toBe(true);
  });

  it("matches a decomposed spelling against the composed row", async () => {
    const composed = "Zweibrücken"; // ü as one code point
    const decomposed = "Zweibrücken"; // u + combining diaeresis
    expect(composed).not.toBe(decomposed);

    const { db } = fakeDb({
      select: (q) => (q.filters.name === composed ? ok({ id: "nfc" }) : ok(q.ilike ? [] : null)),
    });

    const res = await findPlaceIdByName(db, TREE, decomposed);

    expect(res).toEqual({ ok: true, id: "nfc" });
  });

  it("matches when the name is BOTH decomposed and differently cased", async () => {
    // The combination is the case that fell through: normalising only for
    // the exact probe skipped the case-insensitive step for the
    // normalised spelling, so neither half ever saw a matchable string.
    const stored = "Aerschot-België"; // NFC, mixed case
    const typed = "aerschot-belgië"; // NFD *and* lowercased
    expect(typed.normalize("NFC")).toBe(stored.toLowerCase());

    const { db, queries } = fakeDb({
      select: (q) => {
        if (q.ilike) {
          // Postgres ILIKE is byte-based here: it only matches when the
          // pattern is in the same normalization form as the stored row.
          return ok(q.ilike === stored.toLowerCase() ? [{ id: "hit", name: stored }] : []);
        }
        return ok(null); // no exact match in either form
      },
    });

    const res = await findPlaceIdByName(db, TREE, typed);

    expect(res).toEqual({ ok: true, id: "hit" });
    // Both spellings must have been tried against BOTH queries.
    expect(queries.filter((q) => q.ilike).length).toBe(2);
  });

  it("reports a failed lookup instead of calling it 'no such place'", async () => {
    const { db } = fakeDb({ select: () => fail("statement timeout") });

    const res = await findPlaceIdByName(db, TREE, "Amsterdam");

    expect(res).toEqual({ ok: false, message: "statement timeout" });
  });

  it("reports a failure from the ilike step too", async () => {
    const { db } = fakeDb({
      select: (q) => (q.ilike ? fail("connection reset") : ok(null)),
    });

    const res = await findPlaceIdByName(db, TREE, "amsterdam");

    expect(res).toEqual({ ok: false, message: "connection reset" });
  });
});

describe("resolveOrCreatePlace", () => {
  it("returns the existing row without inserting", async () => {
    const { db, queries } = fakeDb({
      select: () => ok({ id: "p1" }),
      insert: () => {
        throw new Error("must not insert when the place already exists");
      },
    });

    await expect(resolveOrCreatePlace(db, TREE, " Amsterdam ")).resolves.toEqual({
      ok: true,
      placeId: "p1",
    });
    expect(queries.every((q) => q.mode === "select")).toBe(true);
  });

  it("inserts the TRIMMED name when nothing matches", async () => {
    const { db, queries } = fakeDb({
      select: () => ok(null),
      insert: () => ok({ id: "new" }),
    });

    await expect(resolveOrCreatePlace(db, TREE, "  Delft  ")).resolves.toEqual({
      ok: true,
      placeId: "new",
    });
    const insert = queries.find((q) => q.mode === "insert");
    expect(insert?.values).toEqual({ tree_id: TREE, name: "Delft" });
  });

  it("treats empty input as 'no place', not as a failure", async () => {
    const { db, queries } = fakeDb({});
    await expect(resolveOrCreatePlace(db, TREE, "   ")).resolves.toEqual({
      ok: true,
      placeId: null,
    });
    expect(queries).toHaveLength(0);
  });

  it("re-reads the winner when it loses the insert race (23505)", async () => {
    // The exact probe misses first time round; by the time the unique
    // violation comes back, the racing request's row is committed.
    let exactProbes = 0;
    const { db } = fakeDb({
      select: (q) => {
        if (q.ilike) return ok([]);
        return ++exactProbes === 1 ? ok(null) : ok({ id: "winner" });
      },
      insert: () => fail("duplicate key value violates unique constraint", "23505"),
    });

    await expect(resolveOrCreatePlace(db, TREE, "Gouda")).resolves.toEqual({
      ok: true,
      placeId: "winner",
    });
    expect(exactProbes).toBe(2);
  });

  it("reports a failure — never a null place — when the 23505 re-read also fails", async () => {
    // The row provably exists, so "absent" is the one answer known to be
    // wrong. Returning it would make the caller erase a birthplace.
    let exactProbes = 0;
    const { db } = fakeDb({
      select: (q) => {
        if (q.ilike) return ok([]);
        return ++exactProbes === 1 ? ok(null) : fail("connection reset");
      },
      insert: () => fail("duplicate key", "23505"),
    });

    const res = await resolveOrCreatePlace(db, TREE, "Gouda");

    expect(res.ok).toBe(false);
  });

  it("reports a failed lookup rather than silently creating a duplicate", async () => {
    const { db, queries } = fakeDb({
      select: () => fail("statement timeout"),
      insert: () => ok({ id: "should-not-happen" }),
    });

    const res = await resolveOrCreatePlace(db, TREE, "Amsterdam");

    expect(res).toEqual({ ok: false, message: "statement timeout" });
    expect(queries.some((q) => q.mode === "insert")).toBe(false);
  });

  it("reports a failed insert, carrying the SQLSTATE so callers can tell why", async () => {
    // 42501 is RLS refusing a member who may not write. The caller maps it
    // to "forbidden" rather than a 500 with the raw policy text in it.
    const { db } = fakeDb({
      select: () => ok(null),
      insert: () => fail("new row violates row-level security policy", "42501"),
    });

    const res = await resolveOrCreatePlace(db, TREE, "Amsterdam");

    expect(res).toEqual({
      ok: false,
      message: "new row violates row-level security policy",
      code: "42501",
    });
  });

  it("carries the SQLSTATE from a failed lookup too", async () => {
    const { db } = fakeDb({ select: () => fail("permission denied", "42501") });

    const res = await resolveOrCreatePlace(db, TREE, "Amsterdam");

    expect(res).toMatchObject({ ok: false, code: "42501" });
  });
});

describe("resolvePlace", () => {
  it("links to the row when one matches", async () => {
    const { db } = fakeDb({ select: () => ok({ id: "p1" }) });
    await expect(resolvePlace(db, TREE, "Amsterdam")).resolves.toEqual({
      place_id: "p1",
      place_text: "",
    });
  });

  it("keeps the typed name as text when nothing matches", async () => {
    const { db } = fakeDb({ select: () => ok(null) });
    await expect(resolvePlace(db, TREE, "  Nowhere  ")).resolves.toEqual({
      place_id: null,
      place_text: "Nowhere",
    });
  });

  it("keeps the typed name as text when the lookup fails — nothing is lost", async () => {
    const { db } = fakeDb({ select: () => fail("statement timeout") });
    await expect(resolvePlace(db, TREE, "Nowhere")).resolves.toEqual({
      place_id: null,
      place_text: "Nowhere",
    });
  });

  it("clears both for empty input", async () => {
    const { db } = fakeDb({});
    await expect(resolvePlace(db, TREE, "  ")).resolves.toEqual({
      place_id: null,
      place_text: "",
    });
  });
});
