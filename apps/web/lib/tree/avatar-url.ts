// Pure public-URL builder for Supabase Storage avatars. The format is
// deterministic — ${supabaseUrl}/storage/v1/object/public/${bucket}/${path}
// — so we don't need a Supabase client (server or browser). Keeping this
// a plain function lets normalizeTreePayload precompute URLs once per
// payload instead of N times per render.
//
// Falls back to null if the Supabase URL env var is missing (should
// never happen in a valid deploy, but we don't want to crash render).
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

export function avatarPublicUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (!SUPABASE_URL) return null;
  return `${SUPABASE_URL}/storage/v1/object/public/person-avatars/${path}`;
}
