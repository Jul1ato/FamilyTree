"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function signOutAction() {
  const db = await createSupabaseServerClient();
  await db.auth.signOut();
  redirect("/login");
}
