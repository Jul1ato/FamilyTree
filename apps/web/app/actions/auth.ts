"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function signOutAction(formData?: FormData) {
  const db = await createSupabaseServerClient();
  await db.auth.signOut();
  const next = formData ? String(formData.get("next") ?? "").trim() : "";
  // Only allow same-origin relative paths (avoid open redirects).
  if (next.startsWith("/") && !next.startsWith("//")) {
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }
  redirect("/login");
}
