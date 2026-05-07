import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { peekInvite } from "@/app/t/[treeId]/members/actions";
import { AcceptInviteButton } from "./AcceptInviteButton";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export const dynamic = "force-dynamic";

export default async function InviteLandingPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();

  const preview = await peekInvite(code);
  const loginHref = `/login?next=${encodeURIComponent(`/invite/${code}`)}`;

  const roleLabel =
    preview?.role === "owner"
      ? t("roleOwner")
      : preview?.role === "editor"
      ? t("roleEditor")
      : t("roleViewer");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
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
              <Link href={`/t/${preview.treeId}/tree-v6`} className="text-xs underline">
                {t("openTree", { name: preview.treeName })}
              </Link>
            </div>
          ) : null}
        </div>
      ) : new Date(preview.expiresAt) < new Date() ? (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {t("inviteExpired")}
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
              <AcceptInviteButton code={code} />
              <p className="mt-3 text-xs text-neutral-500">
                {t("signedInAs", { email: user.email ?? "" })}{" "}
                <Link href={loginHref} className="underline">
                  {t("switchAccount")}
                </Link>
              </p>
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
                href={`/login?mode=signup&next=${encodeURIComponent(`/invite/${code}`)}`}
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
