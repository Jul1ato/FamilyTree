"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useLocale, useT } from "@/lib/i18n/context";
import { presenceLabel } from "@/lib/members/presence";

const PresenceContext = createContext<{ seen: Record<string, string | null>; now: number }>({ seen: {}, now: 0 });

/** Share a single polling request across the entire roster. */
export function MemberPresenceProvider({ treeId, children }: { treeId: string; children: ReactNode }) {
  const [state, setState] = useState({ seen: {} as Record<string, string | null>, now: 0 });
  useEffect(() => {
    let disposed = false;
    let pending = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || pending) return;
      pending = true;
      try {
        const { data, error } = await createSupabaseBrowserClient().rpc("list_tree_member_presence", { p_tree_id: treeId });
        if (!disposed) setState({
          seen: error ? {} : Object.fromEntries((data ?? []).map((row: { user_id: string; last_seen_at: string | null }) => [row.user_id, row.last_seen_at])),
          now: Date.now(),
        });
      } catch {
        if (!disposed) setState({ seen: {}, now: Date.now() });
      } finally {
        pending = false;
      }
    };
    const onVisible = () => { void refresh(); };
    onVisible();
    const timer = window.setInterval(onVisible, 30_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [treeId]);
  return <PresenceContext.Provider value={state}>{children}</PresenceContext.Provider>;
}

export function MemberPresence({ userId }: { userId: string }) {
  const { seen, now } = useContext(PresenceContext);
  const { locale } = useLocale();
  const t = useT();
  const status = presenceLabel(seen[userId] ?? null, now, locale, t);
  return (
    <span className={`mt-1 flex items-center gap-1.5 text-xs ${status.online ? "text-emerald-700" : "text-neutral-500"}`} title={status.online ? t("presenceOnlineHint") : undefined}>
      {status.online ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> : null}
      {status.label}
    </span>
  );
}
