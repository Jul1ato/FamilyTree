import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { sanitizeAppPath } from "@/lib/auth/post-auth-destination";
import { MfaChallengeForm } from "./MfaChallengeForm";

export const dynamic = "force-dynamic";

export default async function MfaChallengePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; force?: string }>;
}) {
  const { next: rawNext = "/trees", error, force } = await searchParams;
  // Both redirect() calls below send the browser to `next` verbatim, so an
  // unsanitized value here is an open redirect on a page that exists to
  // ask for a 2FA code — the ideal shape for a phishing link. The value
  // was already sanitized on the POST side (mfaVerifyChallenge →
  // resolvePostAuthDestination); this closes the GET side. Same helper,
  // so the two paths agree on what a safe destination is.
  const next = sanitizeAppPath(rawNext);
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(next)}`);

  // Only land here if a 2FA challenge is actually needed. If the user
  // ended up here without an unsatisfied AAL2 requirement, bounce back
  // to where they were going. `force=1` skips the bounce — destructive
  // actions require a *fresh* TOTP verification even at AAL2.
  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal && aal.currentLevel === aal.nextLevel && force !== "1") {
    redirect(next);
  }

  const { data: factorList } = await db.auth.mfa.listFactors();
  const totp = factorList?.totp?.[0];
  if (!totp) {
    // User has no verified TOTP factor — nothing to challenge against.
    redirect(next);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <h1 className="mb-1 text-2xl font-semibold">{t("twoFactor")}</h1>
      <p className="mb-6 text-sm text-neutral-600">{t("twoFactorPromptHelp")}</p>

      {error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <MfaChallengeForm factorId={totp.id} next={next} />
    </main>
  );
}
