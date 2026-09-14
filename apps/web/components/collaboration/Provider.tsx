"use client";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { useSessionQuery, useQueryScope } from "@/lib/query/provider";
import { QueryError } from "@/lib/query/store";
import { collaboration } from "@/lib/collaboration/client";
import type { Inbox } from "@/lib/collaboration/types";
import { useLocale } from "@/lib/i18n/context";
import { collaborationLabels } from "@/lib/collaboration/labels";
export const CollaborationContext = createContext(false);
const InboxContext = createContext<{
  enabled: boolean;
  data: Inbox | null;
  error: boolean;
  setData: (data: Inbox) => void;
  reload: () => Promise<void>;
} | null>(null);
export function useSharedInbox() {
  return (
    useContext(InboxContext) ?? {
      enabled: false,
      data: null,
      error: false,
      setData: () => {},
      reload: async () => {},
    }
  );
}
export function CollaborationProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  const scope = useQueryScope();
  const loader = useCallback(
    (signal: AbortSignal) =>
      collaboration<Inbox>(scope!.treeId, "inbox", {}, signal),
    [scope],
  );
  const query = useSessionQuery("inbox", null, loader, false);
  const latest = useRef(query);
  useEffect(() => {
    latest.current = query;
  }, [query]);
  useEffect(() => {
    if (!enabled || !scope) return;
    let active = true,
      pending = false,
      failures = 0,
      last = 0,
      nextAllowed = 0;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(poll, delay);
    };
    const poll = async () => {
      if (!active || pending || document.visibilityState !== "visible") return;
      const freshUntil = latest.current.current().updatedAt + 30000;
      const allowed = Math.max(nextAllowed, freshUntil);
      if (Date.now() < allowed) {
        schedule(allowed - Date.now());
        return;
      }
      if (Date.now() - last < 1000) {
        schedule(1000);
        return;
      }
      // The tree's actual cards, a populated page, or Inbox navigation release
      // background work. No idle-window heuristics hold the primary content up.
      const primary = document.querySelector(
        '[data-node="true"],[data-perf-ready="true"],[data-inbox-shell]',
      );
      if (!primary) {
        schedule(250);
        return;
      }
      pending = true;
      last = Date.now();
      try {
        await latest.current.refresh();
      } finally {
        pending = false;
      }
      const error = latest.current.current().error;
      failures = error ? failures + 1 : 0;
      const delay = error
        ? Math.max(
            [5000, 15000, 30000, 60000][Math.min(failures - 1, 3)],
            error instanceof QueryError ? error.retryAfterMs : 0,
          )
        : 30000;
      nextAllowed = Date.now() + delay;
      if (active) schedule(delay);
    };
    const focus = () => {
      if (document.visibilityState === "visible") void poll();
      else clearTimeout(timer);
    };
    schedule(0);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [enabled, scope]);
  return (
    <CollaborationContext.Provider value={enabled}>
      <InboxContext.Provider
        value={{
          enabled,
          data: query.data ?? null,
          error: !!query.error,
          setData: query.setData,
          reload: query.refresh,
        }}
      >
        {children}
      </InboxContext.Provider>
    </CollaborationContext.Provider>
  );
}
export function useCollaboration() {
  return useContext(CollaborationContext);
}
export function useCollaborationLabels() {
  return collaborationLabels(useLocale().locale);
}
