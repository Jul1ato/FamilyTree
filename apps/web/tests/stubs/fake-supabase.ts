// A minimal stand-in for the Supabase JS client, enough for the import
// path: chainable PostgREST-style builders that resolve to `{data, error}`,
// plus a storage namespace.
//
// Deliberately hand-rolled rather than mocked call-by-call. The failures
// worth testing here are about ORDER — was the tree deleted, was the
// archived object removed, did anything get written after the deadline —
// and an ordered log of what actually happened is the only way to assert
// that without encoding the implementation into the test.

export interface RecordedCall {
  op: string;
  table?: string;
  bucket?: string;
  rows?: number;
  filters?: Record<string, unknown>;
  paths?: string[];
}

export interface FakeSupabaseOptions {
  /** Rows returned by a `.select()` on a table, keyed by table name. */
  selectData?: Record<string, unknown[]>;
  /** Exact counts returned for `{count:"exact", head:true}` queries. */
  counts?: Record<string, number>;
  /** Throw/return an error the Nth time this table is written to. */
  failWriteOn?: { table: string; nth: number };
  /** Make a storage upload fail. */
  failUpload?: boolean;
}

export interface FakeSupabase {
  calls: RecordedCall[];
  from: (table: string) => any;
  storage: { from: (bucket: string) => any };
  /** Every op recorded, as "op:table" strings, in order. */
  trace(): string[];
  /** True if `needle` was recorded after `after`. */
  happenedAfter(needle: string, after: string): boolean;
}

export function fakeSupabase(options: FakeSupabaseOptions = {}): FakeSupabase {
  const calls: RecordedCall[] = [];
  const writeCounts = new Map<string, number>();

  // Rows the caller has written, echoed back with generated ids on the
  // next select. Without this the seeder's id-map reads come back empty,
  // every later step decides its rows are orphaned, and the test passes
  // while exercising almost nothing.
  const store = new Map<string, Record<string, unknown>[]>();
  const remember = (table: string, rows: unknown[]) => {
    const list = store.get(table) ?? [];
    for (const row of rows as Record<string, unknown>[]) {
      // A row carrying an id is an update of something already stored
      // (the place-FK second pass), not a new row.
      if (row && typeof row === "object" && "id" in row) continue;
      list.push({ ...row, id: `${table}-${list.length + 1}` });
    }
    store.set(table, list);
  };

  const result = (data: unknown, error: unknown = null, count?: number) => {
    const payload = { data, error, count };
    // A PostgREST builder is a thenable that also carries more builder
    // methods, so every step has to be both.
    const builder: any = {
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(payload).then(resolve),
      select: () => builder,
      eq: () => builder,
      lt: () => builder,
      not: () => builder,
      order: () => builder,
      range: () => builder,
      limit: () => builder,
      single: () => builder,
      maybeSingle: () => builder,
    };
    return builder;
  };

  const from = (table: string) => ({
    insert(rows: unknown) {
      const rowCount = Array.isArray(rows) ? rows.length : 1;
      calls.push({ op: "insert", table, rows: rowCount });
      const n = (writeCounts.get(table) ?? 0) + 1;
      writeCounts.set(table, n);
      if (options.failWriteOn?.table === table && options.failWriteOn.nth === n) {
        return result(null, { message: `injected failure on ${table} write ${n}` });
      }
      const single = Array.isArray(rows) ? rows[0] : rows;
      return result({ id: `${table}-id-1`, ...(single as object) });
    },
    upsert(rows: unknown[]) {
      calls.push({ op: "upsert", table, rows: rows.length });
      const n = (writeCounts.get(table) ?? 0) + 1;
      writeCounts.set(table, n);
      if (options.failWriteOn?.table === table && options.failWriteOn.nth === n) {
        return result(null, { message: `injected failure on ${table} write ${n}` });
      }
      remember(table, rows);
      return result(rows);
    },
    update(patch: Record<string, unknown>) {
      calls.push({ op: "update", table, filters: patch });
      return result(null);
    },
    delete() {
      calls.push({ op: "delete", table });
      return result(null);
    },
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      calls.push({ op: "select", table });
      if (opts?.head) return result(null, null, options.counts?.[table] ?? 0);
      // An explicit fixture wins; otherwise hand back what was written.
      return result(options.selectData?.[table] ?? store.get(table) ?? []);
    },
  });

  const storage = {
    from: (bucket: string) => ({
      async upload(path: string, _body: unknown) {
        calls.push({ op: "storage.upload", bucket, paths: [path] });
        return options.failUpload
          ? { data: null, error: { message: "injected upload failure" } }
          : { data: { path }, error: null };
      },
      async remove(paths: string[]) {
        calls.push({ op: "storage.remove", bucket, paths });
        return { data: paths.map((p) => ({ name: p })), error: null };
      },
      async download() {
        calls.push({ op: "storage.download", bucket });
        return { data: null, error: { message: "not implemented" } };
      },
    }),
  };

  return {
    calls,
    from,
    storage,
    trace: () => calls.map((c) => (c.table ? `${c.op}:${c.table}` : `${c.op}:${c.bucket}`)),
    happenedAfter(needle, after) {
      const trace = calls.map((c) => (c.table ? `${c.op}:${c.table}` : `${c.op}:${c.bucket}`));
      const i = trace.indexOf(after);
      const j = trace.indexOf(needle);
      return i >= 0 && j > i;
    },
  };
}
