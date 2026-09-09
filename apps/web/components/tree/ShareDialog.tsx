"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import type { FilterMode } from "@/lib/tree/pedigree-v3";
import type { Member } from "@/app/t/[treeId]/members/actions";
import { BranchShareForm } from "@/components/share/BranchShareForm";
import { ShareAccessCard } from "@/components/share/ShareAccessCard";
import { Dialog } from "@/components/ui/Dialog";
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
  initialOpen = false,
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
  // Set once by the header's Tools menu (via ?open=share) to land with
  // the dialog already open instead of requiring the toolbar click too.
  initialOpen?: boolean;
}) {
  const t = useT();
  const titleId = useId();
  const [open, setOpen] = useState(initialOpen);
  // A click-away must not be able to destroy a link that was just
  // minted and not yet copied. The create button sits at the bottom of
  // a tall form, and on success that form collapses to a short success
  // card — so the panel shrinks out from under the cursor and the very
  // next click lands on the backdrop. Losing the URL that way means
  // going to the members page to find it, which is exactly what
  // happened.
  const formState = useRef<"idle" | "busy" | "created">("idle");
  // (The Dialog component's backdrop check is pointerdown-based, so a
  // drag that starts inside the panel — selecting the URL to copy it by
  // hand — and ends outside still never closes anything.)

  const bodyRef = useRef<HTMLDivElement | null>(null);

  const onFormStateChange = useCallback((s: "idle" | "busy" | "created") => {
    const wasCreated = formState.current === "created";
    formState.current = s;
    // The form was tall and is now a short success card: without this
    // the body can stay scrolled past the link that just appeared.
    if (s === "created" && !wasCreated) bodyRef.current?.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [open]);

  function close() {
    formState.current = "idle";
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("toolbarShare")}
        title={t("toolbarShare")}
        aria-haspopup="dialog"
        aria-expanded={open}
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
        {/* Icon-only below md — the trigger sits beside the phone
            toolbar's search box, where the label doesn't fit. */}
        <span className="hidden md:inline">{t("toolbarShare")}</span>
      </button>

      <Dialog
        open={open}
        onClose={() => {
          // While creating, and once a link exists, backdrop/Escape
          // dismissal is inert here: the header's Close (and the
          // document-level Escape effect above) still close for anyone
          // who means it.
          if (formState.current !== "idle") return;
          close();
        }}
        size="lg"
        labelledBy={titleId}
        panelClassName="text-sm"
      >
            <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
              <div id={titleId} className="text-base font-semibold">
                {t("shareDialogTitle")}
              </div>
              <button
                type="button"
                onClick={close}
                className="text-xs text-neutral-500 hover:text-neutral-900"
              >
                {t("shareBranchClose")}
              </button>
            </div>

            <div ref={bodyRef} className="overflow-y-auto p-4">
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
                    onStateChange={onFormStateChange}
                    onPreviewBranch={(rootId, depth, mode) => {
                      close();
                      onPreviewBranch(rootId, depth, mode);
                    }}
                  />
                }
              />
            </div>
      </Dialog>
    </>
  );
}
