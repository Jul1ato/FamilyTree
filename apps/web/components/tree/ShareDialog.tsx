"use client";

import { useEffect, useId, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import type { Member } from "@/app/t/[treeId]/members/actions";
import { BranchShareForm } from "@/components/share/BranchShareForm";
import { ShareAccessCard } from "@/components/share/ShareAccessCard";
import {
  TOOLBAR_ACTION_ICON,
  TOOLBAR_GHOST_ACTION,
} from "@/components/tree/toolbar-action-styles";

// The single "Share" entry point: a view link (no account needed) and a
// member invite (with account), one decision instead of two unrelated
// features — the view link used to live only behind "This branch
// (descendants)" in the filter dropdown, which is why nobody could find
// it.
export function ShareDialog({
  treeId,
  persons,
  indexes,
  currentFocusId,
  currentMode,
  currentGensUp,
  currentGensDown,
  memberRole,
  onPreviewBranch,
}: {
  treeId: string;
  persons: TreePerson[];
  indexes: TreeIndexes;
  currentFocusId: string;
  currentMode: FilterMode;
  currentGensUp: number;
  currentGensDown: number;
  memberRole: Member["role"];
  onPreviewBranch: (rootId: string, depth: number, mode?: FilterMode) => void;
}) {
  const t = useT();
  const titleId = useId();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={TOOLBAR_GHOST_ACTION}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={TOOLBAR_ACTION_ICON}
        >
          <circle cx="12.1" cy="3.6" r="1.9" />
          <circle cx="3.9" cy="8" r="1.9" />
          <circle cx="12.1" cy="12.4" r="1.9" />
          <path d="M5.6 7.1 10.4 4.5M5.6 8.9l4.8 2.6" />
        </svg>
        {t("toolbarShare")}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
          onClick={() => setOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="flex max-h-[90vh] w-full max-w-lg flex-col rounded bg-white text-sm shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
              <div id={titleId} className="text-base font-semibold">
                {t("shareDialogTitle")}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs text-neutral-500 hover:text-neutral-900"
              >
                {t("shareBranchClose")}
              </button>
            </div>

            <div className="overflow-y-auto p-4">
              <ShareAccessCard
                treeId={treeId}
                actorRole={memberRole}
                linkPane={
                  <BranchShareForm
                    treeId={treeId}
                    persons={persons}
                    indexes={indexes}
                    initialRootId={currentFocusId}
                    initialMode={currentMode}
                    initialGensUp={currentGensUp}
                    initialGensDown={currentGensDown}
                    onPreviewBranch={(rootId, depth, mode) => {
                      setOpen(false);
                      onPreviewBranch(rootId, depth, mode);
                    }}
                  />
                }
              />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
