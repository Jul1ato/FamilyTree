import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { skewRetryFetch } from "./skew-retry-fetch";

// Server-side Supabase client. Reads auth from the Next.js cookie store
// so RLS sees the real user. Use this inside server components, route
// handlers, and server actions.

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const url = requirePublic("NEXT_PUBLIC_SUPABASE_URL");
  const anon = requirePublic("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  return createServerClient(url, anon, {
    // Absorbs the "JWT issued at future" clock-skew window — see
    // skew-retry-fetch.ts.
    global: { fetch: skewRetryFetch },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(list: { name: string; value: string; options?: Record<string, unknown> }[]) {
        try {
          for (const { name, value, options } of list) {
            // @supabase/ssr's DEFAULT_COOKIE_OPTIONS has no `secure`, and
            // this is the writer for every server action and route
            // handler — including the one that writes the freshly minted
            // AAL2 session after an MFA verify. Middleware and
            // /auth/callback both set it explicitly; without it here the
            // flag would depend on whichever layer wrote last, and the
            // paths in AUTH_REFRESH_SKIP (/t/*, /trees — see middleware.ts)
            // never reach the layer that does.
            cookieStore.set(name, value, {
              ...options,
              sameSite: "lax",
              secure: process.env.NODE_ENV === "production",
            });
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
