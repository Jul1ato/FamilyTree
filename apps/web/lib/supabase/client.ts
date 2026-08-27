"use client";

import { createBrowserClient } from "@supabase/ssr";
import { skewRetryFetch } from "./skew-retry-fetch";

let cached: ReturnType<typeof createBrowserClient> | null = null;

// Browser-side Supabase client. Single instance per tab, session lives
// in cookies so server components can read it too.
export function createSupabaseBrowserClient() {
  if (cached) return cached;
  cached = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    // Absorbs the "JWT issued at future" clock-skew window — see
    // skew-retry-fetch.ts.
    { global: { fetch: skewRetryFetch } }
  );
  return cached;
}
