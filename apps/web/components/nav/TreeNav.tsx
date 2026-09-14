"use client";

import { IntentLink as Link } from "./IntentLink";
import { useId, type ReactNode } from "react";
import { useInbox } from "@/components/collaboration/Inbox";
import { useCollaborationLabels } from "@/components/collaboration/Provider";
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
  canAdmin: boolean;
  canViewRecords: boolean;
  trashCount: number;
}

const NAV_ITEM =
  "inline-flex min-h-11 items-center sm:min-h-10 justify-center rounded-lg px-3 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700";
const NAV_ACTIVE = "bg-emerald-50 text-emerald-950 ring-1 ring-inset ring-emerald-900/10";
const MENU_ROW =
  "flex min-h-11 w-full sm:min-h-10 items-center gap-3 rounded-md px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100 focus-visible:bg-neutral-100 focus:outline-none";

export function TreeNav({
  treeId, email, userId, accountName, accountAvatarUrl,
  canAdmin, canViewRecords, trashCount,
}: Props) {
  const t = useT();
  const pathname = usePathname();
  const base = `/t/${treeId}`;
  const isActive = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const treeActive = isActive(`${base}/tree-v6`) || isActive(`${base}/tree`) || isActive(`${base}/start`) || pathname === base;
  const primary = [
    { href: `${base}/tree-v6`, label: t("navTree"), active: treeActive },
    { href: `${base}/photos`, label: t("navPhotos"), active: isActive(`${base}/photos`) },
    { href: `${base}/sources`, label: t("navSources"), active: isActive(`${base}/sources`) },
    ...(canViewRecords ? [{ href: `${base}/records`, label: t("navResearch"), active: isActive(`${base}/records`) }] : []),
  ];
  const moreActive = ["insights", "members", "inbox", "discussions", "health", "changes", "trash", "settings"].some(path => isActive(`${base}/${path}`));

  return (
    <nav aria-label={t("navTreeNavigation")} className="flex shrink-0 items-center gap-2">
      <div className="hidden items-center gap-1 sm:flex">
        {primary.map(item => <Link key={item.href} href={item.href} prefetch={true}
          aria-current={item.active ? "page" : undefined}
          className={`${NAV_ITEM} ${item.active ? NAV_ACTIVE : ""}`}>
          {item.label}
        </Link>)}
      </div>
      <MoreMenu treeId={treeId} primary={primary} canAdmin={canAdmin} trashCount={trashCount} active={moreActive} isActive={isActive} />
      <div className="ml-1 border-l border-neutral-200 pl-3">
        <AccountMenu email={email} userId={userId} name={accountName} avatarUrl={accountAvatarUrl} profileHref={`${base}/members/${userId}`} />
      </div>
    </nav>
  );
}

function MoreMenu({ treeId, primary, canAdmin, trashCount, active, isActive }: {
  treeId: string;
  primary: Array<{ href: string; label: string; active: boolean }>;
  canAdmin: boolean;
  trashCount: number;
  active: boolean;
  isActive: (path: string) => boolean;
}) {
  const t = useT();
  const labels = useCollaborationLabels();
  const inbox = useInbox(treeId);
  const base = `/t/${treeId}`;
  const menuId = useId();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } = useHeaderMenu();
  const unread = inbox.enabled && !inbox.error ? inbox.data?.unread ?? 0 : 0;

  function row(href: string, label: string, opts?: { prefetch?: boolean; badge?: number; ariaLabel?: string; active?: boolean }) {
    const current = opts?.active ?? isActive(href);
    return <Link key={href} href={href} prefetch={opts?.prefetch ?? true} role="menuitem"
      aria-label={opts?.ariaLabel} aria-current={current ? "page" : undefined}
      onClick={() => setOpen(false)} className={`${MENU_ROW} ${current ? "bg-emerald-50 font-medium text-emerald-950" : ""}`}>
      <span>{label}</span>
      {!!opts?.badge && opts.badge > 0 && <span className="ml-auto rounded-full bg-neutral-100 px-2 py-0.5 text-xs tabular-nums text-neutral-600">{opts.badge}</span>}
    </Link>;
  }

  function group(label: string, children: ReactNode) {
    return <div role="group" aria-label={label} className="p-2">
      <div role="presentation" className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">{label}</div>
      {children}
    </div>;
  }

  return <div ref={containerRef} className="relative shrink-0">
    <button ref={triggerRef} type="button" onClick={() => setOpen(value => !value)} onKeyDown={onTriggerKeyDown}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      className={`${NAV_ITEM} gap-2 ${active ? NAV_ACTIVE : ""}`}>
      <span className="hidden sm:inline">{t("navMore")}</span>
      <span className="sm:hidden">{t("navMenu")}</span>
      {unread > 0 && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-600" />}
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-neutral-400">
        <path d={open ? "M3 7.5 6 4.5 9 7.5" : "M3 4.5 6 7.5 9 4.5"} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    {open && <div id={menuId} role="menu" aria-label={t("navTreeNavigation")}
      className="absolute right-0 top-full z-30 mt-2 max-h-[calc(100dvh-6rem)] w-72 max-w-[calc(100vw-5rem)] divide-y divide-neutral-100 overflow-y-auto overscroll-contain rounded-xl border border-neutral-200 bg-white shadow-xl">
      {group(t("navExplore"), <>
        <div className="sm:hidden">{primary.map(item => row(item.href, item.label, { active: item.active }))}</div>
        {row(`${base}/insights`, t("navInsights"))}
      </>)}
      {group(t("navFamily"), <>
        {row(`${base}/members`, t("navMembersInvite"))}
        {inbox.enabled && row(`${base}/inbox`, labels.inbox, {
          prefetch: false, badge: unread,
          ariaLabel: inbox.data && !inbox.error ? `${labels.inbox}, ${unread} ${labels.unread}` : labels.inbox,
        })}
      </>)}
      {group(t("navTreeTools"), <>
        {row(`${base}/health`, t("navHealth"))}
        {row(`${base}/changes`, t("navChanges"), { prefetch: false })}
        {row(`${base}/trash`, t("navTrash"), { badge: trashCount })}
      </>)}
      {canAdmin && group(t("navSettings"), <>
        {row(`${base}/settings/privacy`, t("navPrivacy"))}
        {row(`${base}/settings/export`, t("navExport"))}
        {row(`${base}/settings/emails`, t("navEmails"))}
      </>)}
    </div>}
  </div>;
}
