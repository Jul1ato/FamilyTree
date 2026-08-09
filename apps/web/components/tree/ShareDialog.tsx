"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useT } from "@/lib/i18n/context";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import type { Member } from "@/app/t/[treeId]/members/actions";
import { BranchShareForm } from "@/components/share/BranchShareForm";
import { InviteCreateCard } from "@/components/members/InviteCreateCard";

type ShareTab = "branch" | "invite";

// The single "Share" entry point: a branch link (no account needed) and
// a member invite (with account), side by side instead of scattered —
// the branch link used to live only behind "This branch (descendants)"
// in the filter dropdown, which is why nobody could find it.
export function ShareDialog({
  treeId,
  persons,
  indexes,
  currentFocusId,
  currentMode,
  currentGensDown,
  memberRole,
  onPreviewBranch,
}: {
  treeId: string;
  persons: TreePerson[];
  indexes: TreeIndexes;
  currentFocusId: string;
  currentMode: FilterMode;
  currentGensDown: number;
  memberRole: Member["role"];
  onPreviewBranch: (rootId: string, depth: number) => void;
}) {
  const t = useT();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ShareTab>("branch");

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
        onClick={() => {
          setTab("branch");
          setOpen(true);
        }}
        className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[13px] text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
      >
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
            className="w-full max-w-lg rounded bg-white p-4 text-sm shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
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

            <div className="mb-3 flex gap-1 rounded-md border border-neutral-200 bg-neutral-50 p-1 text-xs">
              <button
                type="button"
                onClick={() => setTab("branch")}
                aria-pressed={tab === "branch"}
                className={[
                  "flex-1 rounded px-2 py-1.5 text-left transition-colors",
                  tab === "branch"
                    ? "bg-white font-medium text-neutral-900 shadow-sm"
                    : "text-neutral-600 hover:bg-white/60",
                ].join(" ")}
              >
                {t("shareTabBranch")}
              </button>
              <button
                type="button"
                onClick={() => setTab("invite")}
                aria-pressed={tab === "invite"}
                className={[
                  "flex-1 rounded px-2 py-1.5 text-left transition-colors",
                  tab === "invite"
                    ? "bg-white font-medium text-neutral-900 shadow-sm"
                    : "text-neutral-600 hover:bg-white/60",
                ].join(" ")}
              >
                {t("shareTabInvite")}
              </button>
            </div>

            {tab === "branch" ? (
              <BranchShareForm
                treeId={treeId}
                persons={persons}
                indexes={indexes}
                initialRootId={currentFocusId}
                initialGensDown={currentMode === "branch" ? currentGensDown : 6}
                onPreviewBranch={(rootId, depth) => {
                  setOpen(false);
                  onPreviewBranch(rootId, depth);
                }}
              />
            ) : (
              <div className="space-y-3">
                <InviteCreateCard treeId={treeId} actorRole={memberRole} />
                <Link
                  href={`/t/${treeId}/members`}
                  className="block text-xs text-neutral-500 underline hover:text-neutral-900"
                >
                  {t("navMembersInvite")}
                </Link>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
