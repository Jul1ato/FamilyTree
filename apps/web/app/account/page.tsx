import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AccountClient } from "./AccountClient";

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

  return (
    <main className="mx-auto max-w-2xl px-6 py-8">
      <AccountClient email={user.email ?? ""} provider={provider} />
    </main>
  );
}
