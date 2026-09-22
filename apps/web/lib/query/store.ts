/** Session-only browsing cache. Never stores graph, medical or approval data. */
export type Resource =
  | "insights"
  | "inbox"
  | "member-activity"
  | "photos"
  | "sources"
  | "changes"
  | "record-metadata";
export type Scope = { userId: string; treeId: string; accessScope: string };
export type Key = Scope & { resource: Resource; query?: unknown };
export type State<T> = {
  data?: T;
  error?: unknown;
  refreshing: boolean;
  updatedAt: number;
};
type Entry = {
  key: Key;
  state: State<unknown>;
  listeners: Set<() => void>;
  usedAt: number;
  bytes: number;
  generation: number;
  abort?: AbortController;
  pending?: Promise<void>;
  loader?: (signal: AbortSignal) => Promise<unknown>;
};
export const FRESH_MS = 30_000,
  INACTIVE_MS = 300_000,
  MAX_ENTRIES = 100,
  MAX_BYTES = 10 * 1024 * 1024;
export function normalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(normalize).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${normalize(v)}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}
export const queryKey = (key: Key) =>
  normalize([key.userId, key.treeId, key.accessScope, key.resource, key.query]);
export class QueryError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfterMs = 0,
  ) {
    super(message);
  }
}
export function retryAfterMs(value: string | null, now = Date.now()): number {
  if (!value) return 0;
  const delay = Number.isFinite(Number(value))
    ? Number(value) * 1000
    : Date.parse(value) - now;
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}
export async function readJson<T>(
  url: string,
  signal: AbortSignal,
): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) {
    const retry = res.headers.get("retry-after");
    throw new QueryError(
      res.status,
      `read_failed_${res.status}`,
      retryAfterMs(retry),
    );
  }
  return res.json();
}
export class QueryStore {
  private entries = new Map<string, Entry>();
  constructor(
    private now = () => Date.now(),
    private denied?: (scope: Scope) => void,
  ) {}
  private emit(e: Entry) {
    for (const fn of e.listeners) fn();
  }
  private remove(id: string, e: Entry) {
    e.generation++;
    e.abort?.abort();
    this.entries.delete(id);
  }
  sweep() {
    for (const [id, e] of this.entries)
      if (!e.listeners.size && this.now() - e.usedAt >= INACTIVE_MS)
        this.remove(id, e);
  }
  private entry(key: Key): Entry {
    if (
      !key.userId ||
      !key.treeId ||
      !key.accessScope ||
      ![
        "insights",
        "inbox",
        "member-activity",
        "photos",
        "sources",
        "changes",
        "record-metadata",
      ].includes(key.resource)
    )
      throw new Error("invalid_query_scope");
    this.sweep();
    const id = queryKey(key);
    let e = this.entries.get(id);
    if (!e) {
      if (this.entries.size >= MAX_ENTRIES) {
        const victim = [...this.entries]
          .filter(([, v]) => !v.listeners.size)
          .sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
        if (victim) this.remove(...victim);
        else throw new Error("query_capacity");
      }
      e = {
        key,
        state: { refreshing: false, updatedAt: 0 },
        listeners: new Set(),
        usedAt: this.now(),
        bytes: 0,
        generation: 0,
      };
      this.entries.set(id, e);
    }
    return e;
  }
  read<T>(key: Key): State<T> {
    return this.entry(key).state as State<T>;
  }
  subscribe(key: Key, listener: () => void) {
    const e = this.entry(key);
    e.listeners.add(listener);
    e.usedAt = this.now();
    return () => {
      e.listeners.delete(listener);
      e.usedAt = this.now();
      if (!e.listeners.size) {
        e.generation++;
        e.abort?.abort();
        e.abort = undefined;
        e.pending = undefined;
        e.state = { ...e.state, refreshing: false };
      }
    };
  }
  set<T>(key: Key, data: T, fromFetch = false, updatedAt = this.now()) {
    const e = this.entry(key);
    const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
    if (!fromFetch) {
      e.generation++;
      e.abort?.abort();
      e.abort = undefined;
      e.pending = undefined;
    }
    let total =
      [...this.entries.values()].reduce((n, v) => n + v.bytes, 0) -
      e.bytes +
      bytes;
    for (const [id, v] of [...this.entries]
      .filter(([, v]) => v !== e && !v.listeners.size)
      .sort((a, b) => a[1].usedAt - b[1].usedAt)) {
      if (total <= MAX_BYTES) break;
      total -= v.bytes;
      this.remove(id, v);
    }
    if (total > MAX_BYTES) throw new Error("query_capacity");
    e.bytes = bytes;
    e.usedAt = this.now();
    // A server-rendered snapshot keeps its original age on Back/Forward.
    // Never let a future server clock extend freshness beyond a normal read.
    const readAt = Number.isFinite(updatedAt) ? Math.min(updatedAt, this.now()) : 0;
    e.state = { data, refreshing: false, updatedAt: readAt };
    this.emit(e);
  }
  fetch<T>(
    key: Key,
    loader: (signal: AbortSignal) => Promise<T>,
    force = false,
  ): Promise<void> {
    const e = this.entry(key);
    e.loader = loader;
    if (e.pending) return e.pending;
    if (
      !force &&
      e.state.data !== undefined &&
      this.now() - e.state.updatedAt < FRESH_MS
    )
      return Promise.resolve();
    const generation = ++e.generation;
    const abort = new AbortController();
    e.abort = abort;
    e.state = { ...e.state, error: undefined, refreshing: true };
    this.emit(e);
    const current = () =>
      !abort.signal.aborted &&
      e.generation === generation &&
      this.entries.get(queryKey(key)) === e;
    e.pending = Promise.resolve()
      .then(() => loader(abort.signal))
      .then((data) => {
        if (current()) this.set(key, data, true);
      })
      .catch((error) => {
        if (!current()) return;
        if (
          error instanceof QueryError &&
          (error.status === 401 || error.status === 403)
        ) {
          this.invalidate({ userId: key.userId, treeId: key.treeId }, true);
          this.denied?.(key);
        } else {
          e.state = { ...e.state, error, refreshing: false };
          this.emit(e);
        }
      })
      .finally(() => {
        if (e.generation === generation) {
          e.pending = undefined;
          e.abort = undefined;
        }
      });
    return e.pending;
  }
  invalidate(match: Partial<Scope> & { resource?: Resource }, clear = false) {
    for (const e of this.entries.values())
      if (
        Object.entries(match).every(([k, v]) => e.key[k as keyof Key] === v)
      ) {
        e.generation++;
        e.abort?.abort();
        e.pending = undefined;
        e.abort = undefined;
        if (clear) e.bytes = 0;
        e.state = {
          data: clear ? undefined : e.state.data,
          updatedAt: 0,
          refreshing: false,
          error: clear ? new QueryError(403, "access_changed") : undefined,
        };
        this.emit(e);
        if (!clear && e.listeners.size && e.loader)
          void this.fetch(e.key, e.loader, true);
      }
  }
  clearSession() {
    for (const e of this.entries.values()) {
      e.generation++;
      e.abort?.abort();
      e.state = { refreshing: false, updatedAt: 0 };
      this.emit(e);
    }
    this.entries.clear();
  }
}
