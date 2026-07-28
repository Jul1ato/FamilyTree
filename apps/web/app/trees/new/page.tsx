import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { getT } from "@/lib/i18n/server";
import { createEmptyTree } from "../actions";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export default async function NewTreePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; name?: string }>;
}) {
  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect("/login?next=/trees/new");
  await ensureFreshSession(db as unknown as SupabaseClient);

  // Marketing login often lands here. Members with trees should see
  // their list instead of an empty create form.
  const { count: membershipCount } = await db
    .from("memberships")
    .select("*", { count: "exact", head: true })
    .eq("user_id", user.id);
  if ((membershipCount ?? 0) > 0) {
    redirect("/trees");
  }

  const { error, name: prefilledName } = await searchParams;
  const t = await getT();

  return (
    <main className="mx-auto max-w-xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">{t("newTreeTitle")}</h1>
        <Link href="/trees" className="text-sm text-neutral-500 underline">
          {t("back")}
        </Link>
      </div>

      <p className="mb-4 text-sm text-neutral-600">{t("newTreeHelp")}</p>

      {error ? (
        <p className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <form action={createEmptyTree} className="space-y-4 rounded border border-neutral-200 bg-white p-4">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-800">
            {t("treeNameLabel")}
          </span>
          <input
            name="name"
            required
            maxLength={200}
            defaultValue={prefilledName ?? ""}
            placeholder={t("newTreePlaceholder")}
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            {t("createTree")}
          </button>
          <Link
            href="/trees/import"
            className="text-sm text-neutral-600 underline hover:text-neutral-900"
          >
            {t("orImportHzb")}
          </Link>
        </div>
      </form>
    </main>
  );
}
