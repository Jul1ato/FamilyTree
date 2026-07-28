import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { ResetPasswordForm } from "./ResetPasswordForm";

export const dynamic = "force-dynamic";

function safeAppPath(path: string | undefined): string {
  const trimmed = (path ?? "/trees").trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("://")
  ) {
    return "/trees";
  }
  return trimmed;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next: nextRaw = "/trees", error } = await searchParams;
  const next = safeAppPath(nextRaw);
  const t = await getT();

  // A valid reset email lands here via /auth/callback, which has
  // already exchanged the code for a session. If there's no session,
  // the link expired, was tampered with, or the user navigated here
  // directly — send them back to request a new one.
  const db = await createSupabaseServerClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) {
    redirect(
      `/login/forgot?error=${encodeURIComponent(
        "The reset link is invalid or has expired. Request a new one."
      )}&next=${encodeURIComponent(next)}`
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <h1 className="mb-1 text-2xl font-semibold">{t("resetPasswordTitle")}</h1>
      <p className="mb-6 text-sm text-neutral-600">
        {t("resetPasswordHelp", { email: user.email ?? "" })}
      </p>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <ResetPasswordForm next={next} />

      <p className="mt-6 text-center text-xs text-neutral-500">
        <Link
          href={`/login?next=${encodeURIComponent(next)}`}
          className="underline-offset-4 hover:underline"
        >
          {t("back")}
        </Link>
      </p>
    </main>
  );
}
