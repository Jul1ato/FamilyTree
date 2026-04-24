import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export default async function TreesPage() {
  const db = await createSupabaseServerClient();
  // getSession() reads the cookie locally (no network). Middleware
  // skips updateSession() for /trees, so we own freshness here:
  // ensureFreshSession only hits the auth server when the token is
  // within 60s of expiry. Normal path: <5ms vs the old ~50-100ms.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect("/login?next=/trees");
  await ensureFreshSession(db as unknown as SupabaseClient);

  const t = await getT();

  // RLS restricts this query to trees the user is a member of.
  const { data: trees, error } = await db
    .from("trees")
    .select("id, name, created_at")
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">{t("yourTrees")}</h1>
        <div className="flex items-center gap-4">
          <Link
            href="/trees/import"
            className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
          >
            {t("importHzb")}
          </Link>
          <SignOutButton label={t("signOut")} />
          <LanguageSwitcher />
        </div>
      </div>

      {error ? (
        <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error.message}
        </p>
      ) : null}

      {trees && trees.length > 0 ? (
        <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 bg-white">
          {trees.map((t_) => (
            <li key={t_.id}>
              <Link
                href={`/t/${t_.id}`}
                prefetch={true}
                className="flex items-center justify-between px-4 py-3 hover:bg-neutral-50"
              >
                <span className="font-medium">{t_.name}</span>
                <span className="text-xs text-neutral-500">
                  {new Date(t_.created_at).toLocaleDateString()}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          {t("noTreesYetBefore")}{" "}
          <code className="mx-1 rounded bg-neutral-100 px-1">apps/importer</code>.
        </p>
      )}
    </main>
  );
}

function SignOutButton({ label }: { label: string }) {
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
        {label}
      </button>
    </form>
  );
}
