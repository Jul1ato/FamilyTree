import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; mode?: string }>;
}) {
  const { next = "/trees", error, mode } = await searchParams;
  const isSignup = mode === "signup";

  async function signIn(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const db = await createSupabaseServerClient();
    const { error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      redirect(`/login?error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`);
    }
    redirect(nextParam);
  }

  async function signUp(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const nextParam = String(formData.get("next") ?? "/trees");
    const db = await createSupabaseServerClient();
    const { headers } = await import("next/headers");
    const h = await headers();
    const host = h.get("host") ?? "";
    const proto = h.get("x-forwarded-proto") ?? "https";
    const origin = host ? `${proto}://${host}` : (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000");
    const emailRedirectTo = `${origin}/auth/callback?next=${encodeURIComponent(nextParam)}`;
    const { error } = await db.auth.signUp({ email, password, options: { emailRedirectTo } });
    if (error) {
      redirect(`/login?mode=signup&error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(nextParam)}`);
    }
    redirect(`/login?error=Check%20your%20email%20to%20confirm%20your%20account.&next=${encodeURIComponent(nextParam)}`);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <h1 className="mb-1 text-2xl font-semibold">Family Tree</h1>
      <p className="mb-6 text-sm text-neutral-600">
        {isSignup ? "Create an account" : "Sign in to continue"}
      </p>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <form action={isSignup ? signUp : signIn} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Password
          <input
            type="password"
            name="password"
            required
            minLength={6}
            autoComplete={isSignup ? "new-password" : "current-password"}
            className="rounded border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-600"
          />
        </label>
        <button
          type="submit"
          className="mt-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {isSignup ? "Create account" : "Sign in"}
        </button>
      </form>

      <p className="mt-6 text-center text-xs text-neutral-500">
        {isSignup ? (
          <a href={`/login?next=${encodeURIComponent(next)}`} className="underline">
            Already have an account? Sign in
          </a>
        ) : (
          <a href={`/login?mode=signup&next=${encodeURIComponent(next)}`} className="underline">
            Need an account? Sign up
          </a>
        )}
      </p>
    </main>
  );
}
