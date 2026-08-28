"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { AccountMenu } from "@/components/AccountMenu";
import { useHeaderMenu } from "@/components/nav/use-header-menu";

interface Props {
  treeId: string;
  email: string;
  userId: string;
  accountName: string | null;
  accountAvatarUrl: string | null;
  canManageMembers: boolean;
  canAdmin: boolean;
  canViewRecords: boolean;
  trashCount: number;
}

// py-2/py-2.5 below sm: touch targets. The desktop density is deliberate,
// so the compact padding comes back at sm.
const PILL =
  "rounded-md px-2.5 py-2 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1 sm:py-1.5";
const PILL_ACTIVE = "bg-neutral-100 text-neutral-900";

const MENU_ROW =
  "flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none sm:py-1.5";
const MENU_ROW_ACTIVE = "bg-neutral-50 font-medium text-neutral-900";

export function TreeNav({
  treeId,
  email,
  userId,
  accountName,
  accountAvatarUrl,
  canManageMembers,
  canAdmin,
  canViewRecords,
  trashCount,
}: Props) {
  const t = useT();
  const pathname = usePathname();
  const base = `/t/${treeId}`;

  const isActive = (path: string) =>
    pathname === path || pathname.startsWith(`${path}/`);

  const recordsHref = `${base}/records`;
  const healthHref = `${base}/health`;
  const membersHref = `${base}/members`;
  const privacyHref = `${base}/settings/privacy`;
  const exportHref = `${base}/settings/export`;
  const emailsHref = `${base}/settings/emails`;
  const changesHref = `${base}/changes`;
  const trashHref = `${base}/trash`;

  const manageActive =
    isActive(`${base}/settings`) ||
    isActive(changesHref) ||
    isActive(trashHref);

  return (
    <div className="flex items-center gap-1">
      {canViewRecords ? (
        <Link
          href={recordsHref}
          prefetch={true}
          aria-current={isActive(recordsHref) ? "page" : undefined}
          className={`hidden sm:inline-flex ${PILL} ${isActive(recordsHref) ? PILL_ACTIVE : ""}`}
        >
          {t("navRecords")}
        </Link>
      ) : null}
      <Link
        href={healthHref}
        prefetch={true}
        aria-current={isActive(healthHref) ? "page" : undefined}
        className={`hidden sm:inline-flex ${PILL} ${isActive(healthHref) ? PILL_ACTIVE : ""}`}
      >
        {t("navHealth")}
      </Link>

      <ManageMenu
        base={base}
        canAdmin={canAdmin}
        canViewRecords={canViewRecords}
        canManageMembers={canManageMembers}
        trashCount={trashCount}
        active={manageActive}
        isActive={isActive}
        recordsHref={recordsHref}
        healthHref={healthHref}
        membersHref={membersHref}
        privacyHref={privacyHref}
        exportHref={exportHref}
        emailsHref={emailsHref}
        changesHref={changesHref}
        trashHref={trashHref}
      />

      {/* Everyone gets a way in now that the page carries a roster and
          member profiles. Managers keep the dark primary button — for
          them it is still the place they invite people from — while a
          viewer gets an ordinary pill labelled for what they'll find:
          people, not administration. */}
      {canManageMembers ? (
        <Link
          href={membersHref}
          prefetch={true}
          aria-current={isActive(membersHref) ? "page" : undefined}
          className={`ml-1 rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1 sm:py-1.5 ${isActive(membersHref) ? "bg-neutral-800" : ""}`}
        >
          {t("navMembersInvite")}
        </Link>
      ) : (
        <Link
          href={membersHref}
          prefetch={true}
          aria-current={isActive(membersHref) ? "page" : undefined}
          className={`hidden sm:inline-flex ${PILL} ${isActive(membersHref) ? PILL_ACTIVE : ""}`}
        >
          {t("navPeople")}
        </Link>
      )}

      <AccountMenu
        email={email}
        userId={userId}
        name={accountName}
        avatarUrl={accountAvatarUrl}
        profileHref={`${base}/members/${userId}`}
      />
    </div>
  );
}

function ManageMenu({
  canAdmin,
  canViewRecords,
  canManageMembers,
  trashCount,
  active,
  isActive,
  recordsHref,
  healthHref,
  membersHref,
  privacyHref,
  exportHref,
  emailsHref,
  changesHref,
  trashHref,
}: {
  base: string;
  canAdmin: boolean;
  canViewRecords: boolean;
  canManageMembers: boolean;
  trashCount: number;
  active: boolean;
  isActive: (path: string) => boolean;
  recordsHref: string;
  healthHref: string;
  membersHref: string;
  privacyHref: string;
  exportHref: string;
  emailsHref: string;
  changesHref: string;
  trashHref: string;
}) {
  const t = useT();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } =
    useHeaderMenu();

  function row(
    href: string,
    label: string,
    opts?: { prefetch?: boolean; badge?: number }
  ) {
    const isCurrent = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        {...(opts?.prefetch === false ? {} : { prefetch: true })}
        role="menuitem"
        aria-current={isCurrent ? "page" : undefined}
        onClick={() => setOpen(false)}
        className={`${MENU_ROW} ${isCurrent ? MENU_ROW_ACTIVE : ""}`}
      >
        <span>{label}</span>
        {opts?.badge && opts.badge > 0 ? (
          <span className="ml-auto rounded-full bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-neutral-600">
            {opts.badge}
          </span>
        ) : null}
      </Link>
    );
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
        className={`flex items-center gap-1 ${PILL} ${active ? PILL_ACTIVE : ""}`}
      >
        {t("navManage")}
        <Chevron open={open} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t("navManage")}
          className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-md border border-neutral-200 bg-white py-1 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5"
        >
          {/* Mobile-only duplicates of the top-level links that are
              hidden below sm. Managers keep their always-visible dark
              Members button, so only non-managers need the People row —
              without it a viewer on a phone has no route to the roster
              at all. */}
          <div className="sm:hidden">
            {canViewRecords ? row(recordsHref, t("navRecords")) : null}
            {row(healthHref, t("navHealth"))}
            {!canManageMembers ? row(membersHref, t("navPeople")) : null}
            <div className="border-t border-neutral-100 my-1" />
          </div>

          {canAdmin ? (
            <>
              {row(privacyHref, t("navPrivacy"))}
              {row(exportHref, t("navExport"))}
              {row(emailsHref, t("navEmails"))}
              <div className="border-t border-neutral-100 my-1" />
            </>
          ) : null}

          {/* History is deliberately not prefetched — the page is
              uncached and runs list_tree_changes per request, and this
              menu sits in the viewport on every page in the tree. */}
          {row(changesHref, t("navChanges"), { prefetch: false })}
          {row(trashHref, t("navTrash"), { badge: trashCount })}
        </div>
      ) : null}
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="10"
      height="10"
      viewBox="0 0 10 10"
      className={`shrink-0 text-neutral-400 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path
        d="M2 3.5 L5 6.5 L8 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
