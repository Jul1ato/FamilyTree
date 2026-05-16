"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n/context";

type Props = {
  email: string;
  // Kept for prop-compat with the in-tree call site that passes these,
  // even though the trigger no longer renders them. The account *page*
  // shows everything now.
  role?: string | null;
  treeName?: string | null;
};

export function AccountMenu({ email }: Props) {
  const t = useT();
  const initial = (email[0] ?? "?").toUpperCase();
  return (
    <Link
      href="/account"
      aria-label={t("accountMenu")}
      className="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-900 text-[11px] font-semibold uppercase text-white transition-opacity hover:opacity-80"
    >
      {initial}
    </Link>
  );
}
