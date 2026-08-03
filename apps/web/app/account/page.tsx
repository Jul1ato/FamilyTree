import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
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
    .select("display_name, digest_opt_out")
    .eq("id", user.id)
    .maybeSingle();

  // Only email accounts can hold a TOTP factor we manage; OAuth users
  // rely on their provider's MFA.
  const mfaFactors = provider === "email" ? await listMfaFactors() : [];

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <AccountClient
        email={user.email ?? ""}
        provider={provider}
        displayName={profile?.display_name ?? null}
        digestEnabled={!profile?.digest_opt_out}
        mfaSlot={provider === "email" ? <MfaSection factors={mfaFactors} /> : null}
      />
    </main>
  );
}
