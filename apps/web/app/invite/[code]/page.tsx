import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { peekInvite } from "@/app/t/[treeId]/members/actions";
import { AcceptInviteButton } from "./AcceptInviteButton";

export const dynamic = "force-dynamic";

export default async function InviteLandingPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;

  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();

  // Show the invite preview to everyone — auth is only needed to accept.
  // peek_tree_invite is SECURITY DEFINER so it runs without a session.
  const preview = await peekInvite(code);
  const loginHref = `/login?next=${encodeURIComponent(`/invite/${code}`)}`;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <h1 className="mb-2 text-2xl font-semibold">Family tree invite</h1>

      {!preview ? (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          This invite link isn&apos;t valid or has already expired.
          {user ? (
            <div className="mt-3">
              <Link href="/trees" className="text-xs underline">
                Go to your trees
              </Link>
            </div>
          ) : null}
        </div>
      ) : preview.accepted ? (
        <div className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          This invite has already been used.
          {user ? (
            <div className="mt-3">
              <Link href={`/t/${preview.treeId}/tree`} className="text-xs underline">
                Open &ldquo;{preview.treeName}&rdquo;
              </Link>
            </div>
          ) : null}
        </div>
      ) : new Date(preview.expiresAt) < new Date() ? (
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          This invite has expired. Ask the owner for a new one.
        </div>
      ) : (
        <div className="rounded border border-neutral-200 bg-white p-4">
          <p className="mb-1 text-sm text-neutral-600">You&apos;ve been invited to</p>
          <p className="mb-3 text-lg font-semibold">{preview.treeName}</p>
          <p className="mb-4 text-sm text-neutral-600">
            You&apos;ll join as{" "}
            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
              {preview.role}
            </span>
            .
          </p>

          {user ? (
            <>
              <AcceptInviteButton code={code} />
              <p className="mt-3 text-xs text-neutral-500">
                Signed in as {user.email}.{" "}
                <Link href={loginHref} className="underline">
                  Switch account
                </Link>
              </p>
            </>
          ) : (
            <div className="space-y-2">
              <Link
                href={loginHref}
                className="block w-full rounded bg-neutral-900 px-4 py-2 text-center text-sm font-medium text-white hover:bg-neutral-800"
              >
                Sign in to accept
              </Link>
              <Link
                href={`/login?mode=signup&next=${encodeURIComponent(`/invite/${code}`)}`}
                className="block w-full rounded border border-neutral-300 px-4 py-2 text-center text-sm text-neutral-700 hover:bg-neutral-50"
              >
                Create account &amp; accept
              </Link>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
