"use client";
import { LOCALES, LANGUAGE_NAMES, type Locale } from "@/lib/i18n/locales";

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
  /**
   * Where "Profile" goes. Null on pages with no tree in scope (the trees
   * list), because a profile is per-tree — it carries a role, a joined
   * date and an activity grid, none of which exist outside one. The row
   * is omitted there rather than guessing at a tree.
   */
  profileHref?: string | null;
};

export function AccountMenu({
  email,
  userId = null,
  name = null,
  avatarUrl = null,
  profileHref = null,
}: Props) {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } =
    useHeaderMenu();

  function changeLanguage(next: Locale) {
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
          {profileHref ? (
            /* Not prefetched, for the reason TreeNav's History link
               isn't: the profile page is deliberately uncached and runs
               list_tree_changes per request, so prefetching it would
               cost that query every time this menu is opened. */
            <Link
              href={profileHref}
              role="menuitem"
              prefetch={false}
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none"
            >
              {t("profile")}
            </Link>
          ) : null}
          <Link
            href="/account"
            role="menuitem"
            prefetch={true}
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none"
          >
            {t("settings")}
          </Link>
          <div className="border-t border-neutral-100" />
          <div role="group" aria-label={t("language")}>
            <p className="px-3 pt-2 text-xs text-neutral-500">{t("language")}</p>
            {LOCALES.map((language) => <button
              key={language} type="button" role="menuitemradio" aria-checked={locale === language}
              onClick={() => changeLanguage(language)}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm text-neutral-700 hover:bg-neutral-50 focus-visible:bg-neutral-50"
            >
              {LANGUAGE_NAMES[language]}<span aria-hidden>{locale === language ? "✓" : ""}</span>
            </button>)}
          </div>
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
