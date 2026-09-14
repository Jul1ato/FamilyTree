"use client";

import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { useEffect } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** One heartbeat per visible tab; hidden/prerendered pages never count as visits.
 * No offline write: closing one tab must not mark another open tab offline.
 */
export function PresenceTracker() {
  useEffect(() => {
    const db = createSupabaseBrowserClient();
    let userId: string | null = null;
    let lastSent = 0;
    let pending = false;
    let disposed = false;
    const touch = async () => {
      if (disposed || !userId || document.visibilityState !== "visible" ||
          pending || Date.now() - lastSent < 25_000) return;
      if(!document.querySelector('[data-perf-ready="true"],[data-node="true"]'))return;
      pending = true;
      lastSent = Date.now();
      try {
        await db.rpc("touch_member_presence");
      } catch {
        // Presence is best effort; a failed heartbeat cannot interrupt the app.
      } finally {
        pending = false;
      }
    };
    const { data: { subscription } } = db.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      const nextId = session?.user.id ?? null;
      if (nextId !== userId) lastSent = 0;
      userId = nextId;
      // Leave the auth callback before doing anything with the client.
      queueMicrotask(() => { void touch(); });
    });
    const onVisible = () => { void touch(); };
    const timer = window.setInterval(onVisible, 30_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      disposed = true;
      subscription.unsubscribe();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, []);
  return null;
}
