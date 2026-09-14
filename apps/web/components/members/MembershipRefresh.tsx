"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Refresh role-dependent server UI when another member changes our access. */
export function MembershipRefresh({ treeId, userId, role }: {
  treeId: string;
  userId: string;
  role: string;
}) {
  const router = useRouter();
  useEffect(() => {
    let disposed = false;
    let pending = false;
    const check = async () => {
      if (disposed || pending || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const { data, error } = await createSupabaseBrowserClient()
          .from("memberships").select("role")
          .eq("tree_id", treeId).eq("user_id", userId).maybeSingle();
        if (!disposed && !error && data?.role !== role) router.refresh();
      } catch {
        // Retry on the next tick or reconnect; writes still enforce database permissions.
      } finally {
        pending = false;
      }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 30_000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [treeId, userId, role, router]);
  return null;
}
