import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "./env.js";

// Service-role client. Bypasses RLS entirely — only use server-side /
// in the importer. Never expose this key to the browser.
export function serviceClient(): SupabaseClient {
  const url = requireEnv("SUPABASE_URL");
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "X-Client-Info": "ft-importer" } },
  });
}
