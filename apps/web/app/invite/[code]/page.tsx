import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { peekInvite } from "@/app/t/[treeId]/members/actions";
import { AcceptInviteButton } from "./AcceptInviteButton";
import { getT } from "@/lib/i18n/server";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { signOutAction } from "@/app/actions/auth";

export const dynamic = "force-dynamic";

export default async function InviteLandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ e?: string }>;
}) {
  const { code } = await params;
  const { e: autoAcceptError } = await searchParams;
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();

  const preview = await peekInvite(code);
  const loginHref = `/login?next=${encodeURIComponent(`/invite/${code}`)}`;
  const roleLabel = treeRoleLabel(t, preview?.role);
  const invitePath = `/invite/${code}`;
  const isOwnInvite = !!(user && preview && preview.createdBy === user.id);
  const inviteExpired = !!(
    preview && new Date(preview.expiresAt) < new Date()
  );

  let existingMembershipRole: string | null = null;
  if (user && preview?.treeId) {
    const { data: membership } = await db
      .from("memberships")
      .select("role")
      .eq("tree_id", preview.treeId)
      .eq("user_id", user.id)
      .maybeSingle();
    existingMembershipRole = membership?.role ?? null;
  }

  // Already a member — skip the landing chrome and open the tree.
  if (user && preview?.treeId && existingMembershipRole) {
    redirect(`/t/${preview.treeId}/tree-v6`);
  }

  // Signed-in invitee with an open invite: join automatically so they
  // don't need a second click after email confirm / login. The actual
  // accept happens in a route handler, not here — mutating during render
  // isn't supported (revalidateTag/revalidatePath throw), and accepting
  // during render if this page ever gets prerendered or revisited would
  // needlessly re-attempt a single-use code. `autoAcceptError` guards
  // against a redirect loop when that route sends us back with `?e=`.
  if (
    user &&
    preview &&
    !preview.accepted &&
    !inviteExpired &&
    !isOwnInvite &&
    !existingMembershipRole &&
    !autoAcceptError
  ) {
    redirect(`/invite/${code}/accept`);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t("familyTreeInvite")}</h1>
        <LanguageSwitcher />
      </div>

      {!preview ? (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t("invalidInvite")}
          {user ? (
            <div className="mt-3">
              <Link href="/trees" className="text-xs underline">
                {t("goToYourTrees")}
              </Link>
            </div>
          ) : null}
        </div>
      ) : preview.accepted ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {t("inviteAlreadyUsed")}
          {user ? (
            <div className="mt-3">
              <Link href="/trees" className="text-xs underline">
                {t("goToYourTrees")}
              </Link>
            </div>
          ) : (
            <div className="mt-3">
              <Link href={loginHref} className="text-xs underline">
                {t("signInToAccept")}
              </Link>
            </div>
          )}
        </div>
      ) : inviteExpired ? (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t("inviteExpired")}
        </div>
      ) : isOwnInvite ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <p>{t("inviteOwnLinkBlocked")}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Link
              href={`/t/${preview.treeId}/members`}
              className="text-xs font-medium underline underline-offset-2"
            >
              {t("navMembersInvite")}
            </Link>
            <Link href="/trees" className="text-xs underline">
              {t("goToYourTrees")}
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded border border-neutral-200 bg-white p-4">
          <p className="mb-1 text-sm text-neutral-600">{t("youveBeenInvitedTo")}</p>
          <p className="mb-3 text-lg font-semibold">{preview.treeName}</p>
          <p className="mb-4 text-sm text-neutral-600">
            {t("youllJoinAs")}{" "}
            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
              {roleLabel}
            </span>
            .
          </p>

          {user ? (
            <>
              {autoAcceptError ? (
                <div className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                  {t("inviteAutoAcceptFailed")}
                </div>
              ) : null}
              <div className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                {t("inviteSignedInWarning", {
                  email: user.email ?? "",
                })}
                <form action={signOutAction} className="mt-3">
                  <input type="hidden" name="next" value={invitePath} />
                  <button
                    type="submit"
                    className="text-xs font-medium underline underline-offset-2 hover:text-amber-900"
                  >
                    {t("switchAccount")}
                  </button>
                </form>
              </div>

              <AcceptInviteButton code={code} />
            </>
          ) : (
            <div className="space-y-2">
              <Link
                href={loginHref}
                className="block w-full rounded bg-neutral-900 px-4 py-2 text-center text-sm font-medium text-white hover:bg-neutral-800"
              >
                {t("signInToAccept")}
              </Link>
              <Link
                href={`/login?mode=signup&next=${encodeURIComponent(invitePath)}`}
                className="block w-full rounded border border-neutral-300 px-4 py-2 text-center text-sm text-neutral-700 hover:bg-neutral-50"
              >
                {t("createAccountAndAccept")}
              </Link>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
