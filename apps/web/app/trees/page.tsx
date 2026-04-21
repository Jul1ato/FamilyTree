import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TreesPage() {
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect("/login?next=/trees");

  // RLS restricts this query to trees the user is a member of. The
  // memberships row inserted by the owner-membership trigger (set up in
  // the migration) is what makes the newly-imported tree visible.
  const { data: trees, error } = await db
    .from("trees")
    .select("id, name, created_at")
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Your trees</h1>
        <div className="flex items-center gap-4">
          <Link
            href="/trees/import"
            className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Import .hzb
          </Link>
          <SignOutButton />
        </div>
      </div>

      {error ? (
        <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.message}
        </p>
      ) : null}

      {trees && trees.length > 0 ? (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {trees.map((t) => (
            <li key={t.id}>
              <Link
                href={`/t/${t.id}`}
                className="flex items-center justify-between px-4 py-3 hover:bg-neutral-50"
              >
                <span className="font-medium">{t.name}</span>
                <span className="text-xs text-neutral-500">
                  {new Date(t.created_at).toLocaleDateString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          You don&apos;t have any trees yet. Import one via the CLI in
          <code className="mx-1 rounded bg-neutral-100 px-1">apps/importer</code>.
        </p>
      )}
    </main>
  );
}

function SignOutButton() {
  async function signOut() {
    "use server";
    const { redirect } = await import("next/navigation");
    const db = await createSupabaseServerClient();
    await db.auth.signOut();
    redirect("/login");
  }
  return (
    <form action={signOut}>
      <button
        type="submit"
        className="text-sm text-neutral-600 underline underline-offset-4 hover:text-neutral-900"
      >
        Sign out
      </button>
    </form>
  );
}
