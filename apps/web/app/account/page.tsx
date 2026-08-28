import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { memberAvatarUrl } from "@/lib/members/profiles";
import { AccountClient } from "./AccountClient";
import { MfaSection } from "./MfaSection";
import { listMfaFactors } from "./mfa-actions";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;
  if (!user) redirect("/login?next=/account");
  await ensureFreshSession(db as unknown as SupabaseClient);

  // app_metadata.provider is the canonical signal for which auth method
  // the user is bound to ("email", "google", etc.). We surface it on the
  // page and use it to decide whether features like "change password"
  // should be offered later.
  const provider = String(user.app_metadata?.provider ?? "email");

  const { data: profile } = await db
    .from("profiles")
    .select("display_name, avatar_path, bio, location, digest_opt_out, story_opt_out")
    .eq("id", user.id)
    .maybeSingle();

  // Every account gets the 2FA section, Google sign-ins included. The old
  // email-only gate existed because disabling a factor asked for the
  // account password, which an OAuth user doesn't have — that check is
  // now a fresh second-factor step-up instead, so the reason is gone and
  // the family members who sign in with Google can finally enrol a key.
  const mfaFactors = await listMfaFactors();

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <AccountClient
        email={user.email ?? ""}
        provider={provider}
        displayName={profile?.display_name ?? null}
        avatarUrl={memberAvatarUrl(profile?.avatar_path ?? null)}
        bio={profile?.bio ?? null}
        location={profile?.location ?? null}
        digestEnabled={!profile?.digest_opt_out}
        storyEnabled={!profile?.story_opt_out}
        mfaSlot={<MfaSection factors={mfaFactors} />}
      />
    </main>
  );
}
