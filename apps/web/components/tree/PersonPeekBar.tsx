"use client";

import { useT } from "@/lib/i18n/context";
import { yearOf } from "@/lib/date";
import type { TreePerson } from "@/lib/tree/types";

// Phone-only answer to a card tap. On desktop a tap opens the 360px
// PersonDrawer beside the canvas; on a phone that drawer is an 85dvh
// sheet, and opening it on every tap would bury the tree the user is
// exploring. This bar names the person in ~60px and offers the sheet
// one tap away. Rendered by FamilyTreeViewerV6 only below md.

export function PersonPeekBar({
  person,
  onDetails,
  onClose,
}: {
  person: TreePerson;
  onDetails: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const birthYear = yearOf(person.birth);
  const deathYear = yearOf(person.death);
  const years =
    birthYear && deathYear
      ? `${birthYear}–${deathYear}`
      : birthYear
        ? `${birthYear}–`
        : deathYear
          ? `–${deathYear}`
          : "";

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-neutral-200 bg-white px-4 py-2 pb-safe shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.35)] md:hidden">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-neutral-900">
          {person.name || t("unnamed")}
        </div>
        {years ? (
          <div className="truncate text-xs text-neutral-500">{years}</div>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onDetails}
        className="h-11 shrink-0 rounded-md bg-neutral-900 px-4 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
      >
        {t("showDetails")}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("shareBranchClose")}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          className="h-4 w-4"
        >
          <path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
