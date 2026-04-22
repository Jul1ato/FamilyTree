import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

// Rendering is implicitly dynamic (we read cookies via getSession),
// so we don't need force-dynamic. Removing it lets Next.js prefetch
// the loading skeleton for this segment when users hover an in-tree
// link, making tab switches feel instant.

export default async function TreeLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const t = await getT();

  const db = await createSupabaseServerClient();
  // getSession() reads the cookie without a network round-trip; the
  // middleware (lib/supabase/middleware.ts) already calls getUser() on
  // every request to validate and refresh the JWT, so relying on the
  // cookie here is safe for /t/[treeId]/* paths. Saves ~100-200ms per
  // tab click since this layout re-runs on every intra-tree navigation.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect(`/login?next=/t/${treeId}`);

  // Fire the three independent queries in parallel. Previously they
  // were sequential (~400ms on top of the auth call); Promise.all
  // collapses them into one round-trip window.
  const [{ data: tree }, { data: membership }, { count: trashCount }] =
    await Promise.all([
      // RLS: this query returns 0 rows if the user isn't a member of
      // the tree, which is how we enforce tenant isolation.
      db.from("trees").select("id, name").eq("id", treeId).maybeSingle(),
      // Role for the header badge.
      db
        .from("memberships")
        .select("role")
        .eq("tree_id", treeId)
        .eq("user_id", user.id)
        .maybeSingle(),
      // Live count of restorable deletions — shown next to the trash
      // link in the header.
      db
        .from("deletion_audit")
        .select("*", { count: "exact", head: true })
        .eq("tree_id", treeId)
        .is("restored_at", null),
    ]);

  if (!tree) notFound();

  const roleLabel = membership?.role
    ? (membership.role === "owner"
        ? t("roleOwner")
        : membership.role === "editor"
        ? t("roleEditor")
        : t("roleViewer"))
    : null;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/trees" className="text-sm text-neutral-500 hover:text-neutral-900">
            {t("navBackToTrees")}
          </Link>
          <h1 className="text-base font-semibold">{tree.name}</h1>
          {roleLabel ? (
            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
              {roleLabel}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-xs text-neutral-500">
          {membership?.role === "owner" ? (
            <Link
              href={`/t/${treeId}/members`}
              className="hover:text-neutral-900"
            >
              {t("navMembers")}
            </Link>
          ) : null}
          <Link
            href={`/t/${treeId}/trash`}
            className="hover:text-neutral-900"
          >
            {t("navTrash")}{trashCount ? ` (${trashCount})` : ""}
          </Link>
          <span>{user.email}</span>
          <LanguageSwitcher />
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}
