"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import { signOutAction } from "@/app/actions/auth";
import { useHeaderMenu } from "@/components/nav/use-header-menu";
import { MemberAvatar } from "@/components/members/MemberAvatar";

type Props = {
  email: string;
  userId?: string | null;
  /** Display name, if set — falls back to email for the initial. */
  name?: string | null;
  /** Their uploaded photo, already pointed at the proxy. */
  avatarUrl?: string | null;
};

export function AccountMenu({ email, userId = null, name = null, avatarUrl = null }: Props) {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } =
    useHeaderMenu();

  function toggleLanguage() {
    const next = locale === "nl" ? "en" : "nl";
    setLocale(next);
    startTransition(() => {
      router.refresh();
    });
    // Stay open — flipping labels immediately is the feedback that the
    // toggle worked.
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("accountMenu")}
        className="rounded-full transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1"
      >
        <MemberAvatar userId={userId} name={name || email} avatarUrl={avatarUrl} size="sm" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t("accountMenu")}
          className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-md border border-neutral-200 bg-white py-1 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5"
        >
          <p className="truncate px-3 py-2 text-xs text-neutral-500">
            {email}
          </p>
          <div className="border-t border-neutral-100" />
          <Link
            href="/account"
            role="menuitem"
            prefetch={true}
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none"
          >
            {t("account")}
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={toggleLanguage}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none"
          >
            <span>{t("language")}</span>
            <span className="text-neutral-400">
              {locale === "nl" ? "Nederlands" : "English"}
            </span>
          </button>
          <div className="border-t border-neutral-100" />
          <form action={signOutAction}>
            <button
              type="submit"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none"
            >
              {t("signOut")}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
