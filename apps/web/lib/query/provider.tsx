"use client";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useSyncExternalStore,
  useState,
} from "react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import {
  QueryStore,
  type Scope,
  type Key,
  type Resource,
  type State,
} from "./store";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  authorizeTreeCache,
  clearTreeCacheSession,
  deleteTreePayload,
} from "@/lib/tree/cache";

const store = new QueryStore(
  () => Date.now(),
  (scope) => {
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent("familytree-access-denied", { detail: scope }),
      );
  },
);
const Context = createContext<Scope | null>(null);
const viewState = new Map<string, unknown>();
let viewStateGeneration = 0;
export function clearSessionViewState() { viewStateGeneration++; viewState.clear(); }
export function sessionViewSlot<T>(scope: Scope | null, name: string) {
  const key = scope ? JSON.stringify([scope.userId, scope.treeId, scope.accessScope, name]) : null;
  const generation = viewStateGeneration;
  return {
    key,
    read: (): T | undefined => key && generation === viewStateGeneration ? viewState.get(key) as T | undefined : undefined,
    write: (value: T) => {
      if (!key || generation !== viewStateGeneration) return;
      if (!viewState.has(key) && viewState.size >= 100) viewState.delete(viewState.keys().next().value!);
      viewState.set(key, value);
    },
  };
}
export function useSessionViewState<T>(
  name: string,
  initial: T,
): [T, (next: T | ((previous: T) => T)) => void] {
  const scope = useQueryScope();
  const slot = useMemo(() => sessionViewSlot<T>(scope, name), [scope, name]);
  const key = slot.key;
  const [state, setState] = useState<{ key: string | null; value: T }>(() => ({
    key,
    value: slot.read() ?? initial,
  }));
  const value =
    state.key === key
      ? state.value
      : slot.read() ?? initial;
  const set = useCallback(
    (next: T | ((previous: T) => T)) => {
      setState((previous) => {
        const old = previous.key === key ? previous.value : slot.read() ?? initial;
        const value =
          typeof next === "function" ? (next as (p: T) => T)(old) : next;
        slot.write(value);
        return { key, value };
      });
    },
    [key, initial, slot],
  );
  return [value, set];
}
let channel: BroadcastChannel | null = null;
export function invalidateQueries(
  scope: Partial<Scope>,
  resource?: Resource,
  clear = false,
) {
  store.invalidate({ ...scope, ...(resource ? { resource } : {}) }, clear);
  channel?.postMessage({ type: "invalidate", scope, resource, clear });
}
/** Lives in the root layout so logout outside /t also clears prior browsing data. */
export function SessionCacheBoundary() {
  useEffect(() => {
    let previous: string | null | undefined;
    const {
      data: { subscription },
    } = createSupabaseBrowserClient().auth.onAuthStateChange(
      (event: AuthChangeEvent, session: Session | null) => {
        const current = session?.user.id ?? null;
        if (
          event === "SIGNED_OUT" ||
          (previous !== undefined && previous !== current) ||
          !current
        ) {
          store.clearSession();
          clearSessionViewState();
          void clearTreeCacheSession();
        }
        previous = current;
      },
    );
    return () => subscription.unsubscribe();
  }, []);
  return null;
}
export function QueryProvider({
  scope,
  children,
}: {
  scope: Scope;
  children: React.ReactNode;
}) {
  const [authorized, setAuthorized] = useState(true);
  const stable = useMemo(
    () => ({userId:scope.userId,treeId:scope.treeId,accessScope:scope.accessScope}),
    [scope.userId, scope.treeId, scope.accessScope],
  );
  useLayoutEffect(
    () => (authorized ? authorizeTreeCache(stable.treeId, stable) : undefined),
    [stable, authorized],
  );
  useEffect(() => {
    const db = createSupabaseBrowserClient();
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange(
      (event: AuthChangeEvent, session: Session | null) => {
        if (event === "SIGNED_OUT" || session?.user.id !== stable.userId) {
          setAuthorized(false);
          store.clearSession();
          clearSessionViewState();
          void clearTreeCacheSession();
        }
      },
    );
    const bc =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("familytree-invalidations-v2");
    channel = bc;
    if (bc)
      bc.onmessage = ({ data }) => {
        if (
          data?.type === "graph" &&
          data.userId === stable.userId &&
          data.treeId === stable.treeId
        ) {
          void deleteTreePayload(stable.treeId);
          window.dispatchEvent(
            new CustomEvent("tree-graph-invalidated", {
              detail: { treeId: stable.treeId },
            }),
          );
        }

        if (
          data?.type === "invalidate" &&
          data.scope?.userId === stable.userId
        ) {
          store.invalidate(
            {
              ...data.scope,
              ...(data.resource ? { resource: data.resource } : {}),
            },
            data.clear === true,
          );
          if (data.clear) {
            setAuthorized(false);
            clearSessionViewState();
            void clearTreeCacheSession();
          }
        }
      };
    const changed = (event: Event) => {
      const treeId = (event as CustomEvent).detail?.treeId ?? stable.treeId;
      invalidateQueries({ userId: stable.userId, treeId }, "record-metadata");
      invalidateQueries({ userId: stable.userId, treeId }, "sources");
      invalidateQueries({ userId: stable.userId, treeId }, "insights");
    };
    window.addEventListener("records-changed", changed);
    const photosChanged = (event: Event) => {
      if ((event as CustomEvent).detail?.treeId === stable.treeId)
        invalidateQueries(stable, "photos");
    };
    const sourcesChanged = (event: Event) => {
      if ((event as CustomEvent).detail?.treeId === stable.treeId) invalidateQueries(stable, "sources");
    };
    window.addEventListener("sources-changed", sourcesChanged);
    const serverChanged = (event: Event) => {
      if ((event as CustomEvent).detail?.treeId === stable.treeId) {
        void deleteTreePayload(stable.treeId);
        window.dispatchEvent(
          new CustomEvent("tree-graph-invalidated", {
            detail: { treeId: stable.treeId },
          }),
        );
        treeChanged(event);
      }
    };
    window.addEventListener("photos-changed", photosChanged);
    window.addEventListener("tree-server-changed", serverChanged);
    const treeChanged = (event: Event) => {
      if ((event as CustomEvent).detail?.treeId !== stable.treeId) return;
      bc?.postMessage({
        type: "graph",
        userId: stable.userId,
        treeId: stable.treeId,
      });
      for (const resource of [
        "insights",
        "photos",
        "sources",
        "changes",
        "member-activity",
        "record-metadata",
      ] as const)
        invalidateQueries(stable, resource);
    };
    const denied = (event: Event) => {
      if ((event as CustomEvent).detail?.treeId === stable.treeId) {
        setAuthorized(false);
        clearSessionViewState();
        invalidateQueries(
          { userId: stable.userId, treeId: stable.treeId },
          undefined,
          true,
        );
        void clearTreeCacheSession();
      }
    };
    window.addEventListener("tree-data-changed", treeChanged);
    window.addEventListener("familytree-access-denied", denied);
    const timer = setInterval(() => store.sweep(), 30000);
    return () => {
      subscription.unsubscribe();
      bc?.close();
      if (channel === bc) channel = null;
      window.removeEventListener("records-changed", changed);
      window.removeEventListener("tree-data-changed", treeChanged);
      window.removeEventListener("familytree-access-denied", denied);
      window.removeEventListener("photos-changed", photosChanged);
      window.removeEventListener("sources-changed", sourcesChanged);
      window.removeEventListener("tree-server-changed", serverChanged);
      clearInterval(timer);
    };
  }, [stable]);
  return (
    <Context.Provider value={stable}>
      {authorized ? (
        children
      ) : (
        <p role="alert">
          Session or access changed. <a href="/trees">Reload / Opnieuw laden</a>
        </p>
      )}
    </Context.Provider>
  );
}
export function useQueryScope() {
  return useContext(Context);
}
const EMPTY: State<never> = { refreshing: false, updatedAt: 0 };
export function useSessionQuery<T>(
  resource: Resource,
  query: unknown,
  loader: (signal: AbortSignal) => Promise<T>,
  enabled = true,
  initialData?: T,
  initialUpdatedAt?: number,
) {
  const scope = useQueryScope();
  const serialized = JSON.stringify(query);
  const key = useMemo<Key | null>(
    () =>
      scope
        ? { ...scope, resource, query: JSON.parse(serialized ?? "null") }
        : null,
    [scope, resource, serialized],
  );
  const subscribe = useCallback(
    (listener: () => void) => (key ? store.subscribe(key, listener) : () => {}),
    [key],
  );
  const snapshot = useCallback(() => (key ? store.read<T>(key) : EMPTY), [key]);
  const serverSnapshot = useMemo<State<T>>(() => initialData !== undefined && initialUpdatedAt !== undefined
    ? {data: initialData, refreshing: false, updatedAt: initialUpdatedAt} : EMPTY, [initialData, initialUpdatedAt]);
  const getServerSnapshot = useCallback(() => serverSnapshot, [serverSnapshot]);
  const state = useSyncExternalStore(subscribe, snapshot, getServerSnapshot);
  const refresh = useCallback(
    () => (key ? store.fetch(key, loader, true) : Promise.resolve()),
    [key, loader],
  );
  // Bootstrap only on the client and before paint. Server rendering must not
  // populate the process-wide store with a caller's private data.
  useLayoutEffect(() => {
    if (key && enabled && initialData !== undefined && initialUpdatedAt !== undefined && store.read<T>(key).data === undefined)
      store.set(key, initialData, false, initialUpdatedAt);
  }, [key, enabled, initialData, initialUpdatedAt]);
  useEffect(() => {
    if (key && enabled) {
      if (initialData !== undefined && store.read<T>(key).data === undefined)
        store.set(key, initialData, false, initialUpdatedAt);
      void store.fetch(key, loader);
    }
  }, [key, loader, enabled, initialData, initialUpdatedAt]);
  return {
    ...state,
    current: snapshot,
    refresh,
    setData: useCallback(
      (data: T) => {
        if (key) store.set(key, data);
      },
      [key],
    ),
  };
}
