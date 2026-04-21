import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

// Server-side Supabase client. Reads auth from the Next.js cookie store
// so RLS sees the real user. Use this inside server components, route
// handlers, and server actions.

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const url = requirePublic("NEXT_PUBLIC_SUPABASE_URL");
  const anon = requirePublic("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  return createServerClient(url, anon, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(list: { name: string; value: string; options?: Record<string, unknown> }[]) {
        try {
          for (const { name, value, options } of list) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components can't set cookies. Middleware refreshes the
          // session on every request, so this no-op is safe.
        }
      },
    },
  });
}

function requirePublic(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `Missing ${name}. Add it to .env.local at the repo root (NEXT_PUBLIC_ prefix required so Next.js exposes it).`
    );
  }
  return v;
}
