"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n/context";

/**
 * The way out of a blocked privileged action.
 *
 * When the 2FA gate refuses — the session isn't AAL2, or the last
 * verification is older than 15 minutes — it hands back a `redirectTo`
 * pointing at /login/mfa?force=1&next=<this page>. Rendering it as a link
 * is the entire remedy. Before this existed the error told people to use
 * an "Account menu → Verify 2FA" entry that was never built, which left
 * the only route out as signing out and back in.
 *
 * The href always comes from the server, which builds it through
 * sanitizeAppPath — never from anything the user typed.
 */
export function MfaReverifyLink({ href }: { href: string }) {
  const t = useT();
  return (
    <Link
      href={href}
      className="font-medium underline underline-offset-4 hover:no-underline"
    >
      {t("twoFactorReverify")} →
    </Link>
  );
}
