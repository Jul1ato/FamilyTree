"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sanitizeAppPath } from "@/lib/auth/safe-path";

export async function signOutAction(formData?: FormData) {
  const db = await createSupabaseServerClient();

  // Read the user BEFORE signing out — afterwards there is no session to
  // attribute the event to. The `logout` value has existed in the 0040
  // enum since day one but nothing ever wrote it, which left the security
  // trail able to show sign-ins and never the sign-out that ended them.
  //
  // getSession(), not getUser(): this is a cookie-local read with no
  // network round trip, and sign-out is not a place to add latency. The
  // worst a tampered cookie buys here is a logout row attributed to an
  // account the tamperer already controls.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;

  await db.auth.signOut();

  if (user) {
    const [{ recordAuthEvent }, { headers }] = await Promise.all([
      import("@/lib/audit/auth-events"),
      import("next/headers"),
    ]);
    await recordAuthEvent({
      event: "logout",
      userId: user.id,
      headers: await headers(),
    });
  }

  const rawNext = formData ? String(formData.get("next") ?? "").trim() : "";
  // Only allow same-origin relative paths (avoid open redirects). The
  // shared helper also catches the backslash form a startsWith check
  // lets through.
  // Anything with a leading slash goes through the shared sanitizer,
  // which also catches the backslash and dot-segment forms a startsWith
  // check lets past; a hostile value lands on /trees, which is where
  // /login sends people anyway. Anything without a leading slash isn't a
  // path at all and falls through to a plain /login.
  if (rawNext.startsWith("/")) {
    redirect(`/login?next=${encodeURIComponent(sanitizeAppPath(rawNext))}`);
  }
  redirect("/login");
}
