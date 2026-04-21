import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Service-role Supabase client. Bypasses RLS — used only in server-side
// paths that need bulk inserts (the .hzb importer). NEVER send this key
// to the browser. The `server-only` import at the top is a compile-time
// guard that forbids importing this file from any client module.

let cached: SupabaseClient | null = null;

export function serviceSupabase(): SupabaseClient {
  if (cached) return cached;
  const url = requireEnv("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "X-Client-Info": "ft-web-import" } },
  });
  return cached;
}

function requireEnv(...names: string[]): string {
  for (const n of names) {
    const v = process.env[n];
    if (v) return v;
  }
  throw new Error(
    `Missing env var (tried ${names.join(", ")}). Fill in .env.local at the repo root.`
  );
}
