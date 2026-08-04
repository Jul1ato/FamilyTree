import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseGedcomBuffer } from "@familytree/gedcom";
import { fakeSupabase } from "../stubs/fake-supabase";
import { seedTreeFromGedcom, verifyCounts } from "@/lib/import/gedcom-seed";

// The failure paths. Every one of these is a way for "no partial imports"
// to be violated quietly, which is worse than a loud failure: the user
// gets a tree that looks fine and is missing people.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const TREE = "tree-uuid";
const JOB = "job-uuid";

const SAMPLE = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Jan /Rozen/
1 SEX M
1 BIRT
2 DATE 12 JAN 1890
2 PLAC Amsterdam
0 @I2@ INDI
1 NAME Anna /Smit/
1 SEX F
0 @I3@ INDI
1 NAME Kees /Rozen/
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE 1915
1 DIV
2 DATE 1930
0 TRLR
`;

const domain = () => parseGedcomBuffer(Buffer.from(SAMPLE));

describe("the seed deadline", () => {
  it("stops at the first batch once the budget is gone", async () => {
    const db = fakeSupabase();
    const assertBudget = () => {
      throw new Error("import budget exhausted at places[0]");
    };

    await expect(
      seedTreeFromGedcom(db as never, TREE, JOB, domain(), assertBudget)
    ).rejects.toThrow(/budget exhausted/);

    // Nothing was written at all — the check runs before the batch, not
    // after it.
    expect(db.calls.filter((c) => c.op === "upsert" || c.op === "insert")).toHaveLength(0);
  });

  it("is checked before every batch, not once at the start", async () => {
    const db = fakeSupabase();
    let allowed = 3;
    const assertBudget = () => {
      if (allowed-- <= 0) throw new Error("import budget exhausted mid-seed");
    };

    await expect(
      seedTreeFromGedcom(db as never, TREE, JOB, domain(), assertBudget)
    ).rejects.toThrow(/budget exhausted/);

    // It got some way in and then stopped — which is the whole point:
    // a check that only ran up front could not catch a slow seed.
    const writes = db.calls.filter((c) => c.op === "upsert" || c.op === "insert");
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.length).toBeLessThan(6);
  });

  it("propagates a database error rather than reporting a partial success", async () => {
    const db = fakeSupabase({ failWriteOn: { table: "persons", nth: 1 } });
    await expect(
      seedTreeFromGedcom(db as never, TREE, JOB, domain(), () => {})
    ).rejects.toMatchObject({ message: expect.stringContaining("injected failure") });
  });
});

describe("count verification", () => {
  const report = {
    placesInserted: 1,
    personsInserted: 3,
    relationsInserted: 3,
    eventsInserted: 1,
    sourcesInserted: 0,
    personSourcesInserted: 0,
    relationsOrphaned: 0,
    relationsDeduped: 0,
    eventsOrphaned: 0,
    archivedFragments: 0,
  };

  it("passes when the database holds exactly what was sent", async () => {
    const db = fakeSupabase({
      counts: { places: 1, persons: 3, relations: 3, life_events: 1, sources: 0 },
    });
    expect(await verifyCounts(db as never, TREE, report)).toBeNull();
  });

  it("reports which table is short, and by how much", async () => {
    const db = fakeSupabase({
      counts: { places: 1, persons: 2, relations: 3, life_events: 1, sources: 0 },
    });
    const mismatch = await verifyCounts(db as never, TREE, report);
    expect(mismatch).toContain("persons");
    expect(mismatch).toContain("3");
    expect(mismatch).toContain("2");
  });

  it("compares against rows SENT, not rows parsed", async () => {
    // The file has 3 parent/partner edges but a tree where one was
    // orphaned would send 2. Verification must use the sent count, or it
    // fails on healthy imports until somebody deletes it.
    const partial = { ...report, relationsInserted: 2 };
    const db = fakeSupabase({
      counts: { places: 1, persons: 3, relations: 2, life_events: 1, sources: 0 },
    });
    expect(await verifyCounts(db as never, TREE, partial)).toBeNull();
  });
});

describe("the seeder's write discipline", () => {
  it("writes only *_raw date columns — decoded ones belong to the triggers", async () => {
    const db = fakeSupabase();
    const written: Record<string, unknown>[] = [];
    const wrapped = {
      ...db,
      from: (table: string) => {
        const real = db.from(table);
        return {
          ...real,
          upsert: (rows: Record<string, unknown>[], opts?: unknown) => {
            if (table === "persons" || table === "relations" || table === "life_events") {
              written.push(...rows);
            }
            return real.upsert(rows, opts);
          },
        };
      },
    };

    await seedTreeFromGedcom(wrapped as never, TREE, JOB, domain(), () => {});

    for (const row of written) {
      for (const forbidden of ["birth_date", "death_date", "marriage_date", "end_date", "event_date"]) {
        expect(
          Object.prototype.hasOwnProperty.call(row, forbidden),
          `${forbidden} must be left to the DB trigger`
        ).toBe(false);
      }
    }
    expect(written.length).toBeGreaterThan(0);
  });

  it("archives one import_records row per person and family", async () => {
    const db = fakeSupabase();
    await seedTreeFromGedcom(db as never, TREE, JOB, domain(), () => {});
    const archive = db.calls.filter((c) => c.table === "import_records");
    expect(archive.length).toBeGreaterThan(0);
    expect(archive.reduce((n, c) => n + (c.rows ?? 0), 0)).toBeGreaterThanOrEqual(3);
  });

  it("seeds places before anything that points at them", async () => {
    const db = fakeSupabase();
    await seedTreeFromGedcom(db as never, TREE, JOB, domain(), () => {});
    expect(db.happenedAfter("upsert:persons", "upsert:places")).toBe(true);
    expect(db.happenedAfter("upsert:relations", "upsert:persons")).toBe(true);
    expect(db.happenedAfter("upsert:life_events", "upsert:relations")).toBe(true);
  });
});

describe("sweepStaleImports", () => {
  let sweep: typeof import("@/app/trees/import/actions").sweepStaleImports;

  beforeEach(async () => {
    ({ sweepStaleImports: sweep } = await import("@/app/trees/import/actions"));
  });

  it("does nothing when there are no running jobs", async () => {
    const db = fakeSupabase({ selectData: { import_jobs: [] } });
    expect(await sweep(db as never)).toBe(0);
    expect(db.calls.filter((c) => c.op === "delete")).toHaveLength(0);
  });

  it("deletes the tree and the archived file for each corpse", async () => {
    const db = fakeSupabase({
      selectData: {
        import_jobs: [
          { id: "j1", tree_id: "t1", file_path: "t1/j1.ged" },
          { id: "j2", tree_id: "t2", file_path: null },
        ],
      },
    });

    expect(await sweep(db as never)).toBe(2);
    expect(db.calls.filter((c) => c.op === "delete" && c.table === "trees")).toHaveLength(2);
    // Only the job that got as far as uploading has an object to remove.
    const removes = db.calls.filter((c) => c.op === "storage.remove");
    expect(removes).toHaveLength(1);
    expect(removes[0].paths).toEqual(["t1/j1.ged"]);
  });

  it("never throws — a sweep failure must not break a fresh import", async () => {
    const exploding = {
      from: () => {
        throw new Error("database on fire");
      },
      storage: { from: () => ({}) },
    };
    await expect(sweep(exploding as never)).resolves.toBe(0);
  });
});
