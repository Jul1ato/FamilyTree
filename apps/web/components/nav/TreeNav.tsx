"use client";

import { IntentLink as Link } from "./IntentLink";
import { useInbox } from "@/components/collaboration/Inbox";
import { useCollaborationLabels } from "@/components/collaboration/Provider";
import { useLocale } from "@/lib/i18n/context";
import { researchCopy } from "@/lib/records/research/copy";
import { RESEARCH_SECTIONS, researchView, navigateResearchView } from "@/lib/records/research/navigation";
import { useSearchParams, usePathname } from "next/navigation";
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
  canAdmin,
  canViewRecords,
  trashCount,
}: Props) {
  const t = useT();
  const pathname = usePathname();
  const base = `/t/${treeId}`;

  const isActive = (path: string) =>
    pathname === path || pathname.startsWith(`${path}/`);

  const treeHref = `${base}/tree-v6`;
  const recordsHref = `${base}/records`;
  const healthHref = `${base}/health`;
  const membersHref = `${base}/members`;
  const privacyHref = `${base}/settings/privacy`;
  const exportHref = `${base}/settings/export`;
  const emailsHref = `${base}/settings/emails`;
  const changesHref = `${base}/changes`;
  const trashHref = `${base}/trash`;

  const manageActive =
    isActive(healthHref) ||
    isActive(`${base}/settings`) ||
    isActive(changesHref) ||
    isActive(`${base}/inbox`) ||
    isActive(trashHref);

  return (
    <nav aria-label={t("navTreeNavigation")} className="flex shrink-0 items-center gap-1">
      <Link
        href={treeHref}
        prefetch={true}
        aria-current={isActive(treeHref) || isActive(`${base}/start`) ? "page" : undefined}
        className={`hidden sm:inline-flex ${PILL} ${isActive(treeHref) || isActive(`${base}/start`) ? PILL_ACTIVE : ""}`}
      >
        {t("navTree")}
      </Link>

      <PhotosMenu treeId={treeId} active={isActive(`${base}/photos`)} />

      {canViewRecords ? (
        <ResearchMenu recordsHref={recordsHref} active={isActive(recordsHref)} />
      ) : null}
      <Link href={`${base}/insights`} aria-current={isActive(`${base}/insights`) ? "page" : undefined} className={`hidden sm:inline-flex ${PILL} ${isActive(`${base}/insights`) ? PILL_ACTIVE : ""}`}>
        {t("navInsights")}
      </Link>
      <Link
        href={membersHref}
        prefetch={true}
        aria-current={isActive(membersHref) ? "page" : undefined}
        className={`hidden sm:inline-flex ${PILL} ${isActive(membersHref) ? PILL_ACTIVE : ""}`}
      >
        {t("navMembers")}
      </Link>

      <ManageMenu
        treeId={treeId}
        treeHref={treeHref}
        canAdmin={canAdmin}
        trashCount={trashCount}
        active={manageActive}
        isActive={isActive}
        healthHref={healthHref}
        membersHref={membersHref}
        privacyHref={privacyHref}
        exportHref={exportHref}
        emailsHref={emailsHref}
        changesHref={changesHref}
        trashHref={trashHref}
      />

      <AccountMenu
        email={email}
        userId={userId}
        name={accountName}
        avatarUrl={accountAvatarUrl}
        profileHref={`${base}/members/${userId}`}
      />
    </nav>
  );
}

function ResearchMenu({ recordsHref, active }: { recordsHref: string; active: boolean }) {
  const t = useT();
  const { locale } = useLocale();
  const copy = researchCopy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  const params = useSearchParams();
  const selected = researchView(params.get("section") ?? (params.has("hintId") ? "records" : undefined));
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } = useHeaderMenu();
  return (
    <div ref={containerRef} className="relative shrink-0">
      <button ref={triggerRef} type="button" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen(value => !value)} onKeyDown={onTriggerKeyDown}
        className={`flex items-center gap-1 ${PILL} ${active ? PILL_ACTIVE : ""}`}>
        {t("navResearch")}<Chevron open={open} />
      </button>
      {open && <div role="menu" aria-label={t("navResearch")}
        className="absolute left-0 top-full z-30 mt-1.5 w-56 rounded-md border border-neutral-200 bg-white py-1 shadow-lg ring-1 ring-black/5">
        {[...RESEARCH_SECTIONS, "records" as const].map(section => {
          const query = new URLSearchParams(active ? params.toString() : "");
          query.delete("hintId");
          query.set("section", section);
          const current = active && selected === section;
          return <Link key={section} href={`${recordsHref}?${query}`} role="menuitem" prefetch={!active}
            aria-current={current ? "page" : undefined} onClick={(event) => {
              setOpen(false);
              if (active && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                navigateResearchView(section);
              }
            }}
            className={`${MENU_ROW} ${current ? MENU_ROW_ACTIVE : ""}`}>
            {section === "records" ? t("navRecords") : copy[section]}
          </Link>;
        })}
      </div>}
    </div>
  );
}

function ManageMenu({
  treeId,
  treeHref,
  canAdmin,
  trashCount,
  active,
  isActive,
  healthHref,
  membersHref,
  privacyHref,
  exportHref,
  emailsHref,
  changesHref,
  trashHref,
}: {
  treeId: string;
  treeHref: string;
  canAdmin: boolean;
  trashCount: number;
  active: boolean;
  isActive: (path: string) => boolean;
  healthHref: string;
  membersHref: string;
  privacyHref: string;
  exportHref: string;
  emailsHref: string;
  changesHref: string;
  trashHref: string;
}) {
  const t = useT();
  const labels = useCollaborationLabels();
  const inbox = useInbox(treeId);
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } =
    useHeaderMenu();

  function row(
    href: string,
    label: string,
    opts?: { prefetch?: boolean; badge?: number; ariaLabel?: string }
  ) {
    const isCurrent = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        prefetch={opts?.prefetch ?? true}
        role="menuitem"
        aria-label={opts?.ariaLabel}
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
        <span className="hidden sm:inline">{t("navManage")}</span>
        <span className="sm:hidden">{t("navMenu")}</span>
        <Chevron open={open} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={t("navManage")}
          className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-md border border-neutral-200 bg-white py-1 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5"
        >
          <div className="sm:hidden">
            {row(treeHref, t("navTree"))}
            {row(`/t/${treeId}/insights`, t("navInsights"))}
            {row(membersHref, t("navMembers"))}
            <div className="my-1 border-t border-neutral-100" />
          </div>

          {row(healthHref, t("navHealth"))}
          {/* History runs an uncached query, so avoid prefetching it. */}
          {row(changesHref, t("navChanges"), { prefetch: false })}
          {inbox.enabled ? row(`/t/${treeId}/inbox`, labels.inbox, {
            prefetch: false,
            badge: inbox.error ? undefined : inbox.data?.unread,
            ariaLabel: inbox.data && !inbox.error ? `${labels.inbox}, ${inbox.data.unread} ${labels.unread}` : labels.inbox,
          }) : null}
          {row(trashHref, t("navTrash"), { badge: trashCount })}

          {canAdmin ? (
            <>
              <div className="my-1 border-t border-neutral-100" />
              {row(privacyHref, t("navPrivacy"))}
              {row(exportHref, t("navExport"))}
              {row(emailsHref, t("navEmails"))}
            </>
          ) : null}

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

function PhotosMenu({ treeId, active }: { treeId: string; active: boolean }) {
  const t = useT();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } = useHeaderMenu();
  return <div ref={containerRef} className="relative shrink-0">
    <button ref={triggerRef} type="button" onClick={() => setOpen(!open)} onKeyDown={onTriggerKeyDown}
      aria-haspopup="menu" aria-expanded={open} className={`flex items-center gap-1 ${PILL} ${active ? PILL_ACTIVE : ""}`}>
      {t("navPhotos")}<Chevron open={open} />
    </button>
    {open && <div role="menu" aria-label={t("navPhotos")} className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-md border border-neutral-200 bg-white py-1 shadow-lg">
      <Link role="menuitem" href={`/t/${treeId}/photos`} onClick={() => setOpen(false)} className={MENU_ROW}>{t("photosMine")}</Link>
      <Link role="menuitem" href={`/t/${treeId}/photos?view=portraits`} onClick={() => setOpen(false)} className={MENU_ROW}>{t("photosPortraits")}</Link>
    </div>}
  </div>;
}
