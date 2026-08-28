"use client";

import { useEffect, useId, useRef } from "react";
import { useT } from "@/lib/i18n/context";
import type { ApplyMode, ProviderId } from "@/lib/records/ai-settings";
import { RecordsWorkspace } from "./RecordsWorkspace";

// The records workspace, opened as a dialog over the tree instead of a
// page navigation — the same overlay pattern as ShareDialog. The canvas
// underneath is exactly where the reviewer was, and closing (Escape,
// backdrop, or the button) puts them right back on it instead of a
// browser-back.
//
// `appliedRef` — not state — tracks whether anything landed in the tree
// during this open. It's only read once, on close, and putting it in
// state would re-render the whole overlay on every apply for a fact
// nothing here displays.

interface Props {
  treeId: string;
  modeCeiling: ApplyMode;
  availableProviders: ProviderId[];
  aiConfigured: boolean;
  focus: { id: string; name: string; deceased: boolean } | null;
  initialMode: ApplyMode;
  /** Opened from a specific find's badge/button rather than a general focus. */
  initialHintId?: string | null;
  onClose: () => void;
  /** Something was applied — re-read the payload once the overlay closes. */
  onTreeChanged: () => void;
}

export function RecordsOverlay({
  treeId,
  modeCeiling,
  availableProviders,
  aiConfigured,
  focus,
  initialMode,
  initialHintId,
  onClose,
  onTreeChanged,
}: Props) {
  const t = useT();
  const titleId = useId();
  const appliedRef = useRef(false);

  function close() {
    if (appliedRef.current) onTreeChanged();
    onClose();
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4"
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-[92vh] w-full max-w-5xl flex-col rounded bg-white text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
          <div id={titleId} className="text-base font-semibold">
            {t("recOverlayTitle")}
          </div>
          <button
            type="button"
            onClick={close}
            className="text-xs text-neutral-500 hover:text-neutral-900"
          >
            {t("shareBranchClose")}
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <RecordsWorkspace
            treeId={treeId}
            modeCeiling={modeCeiling}
            availableProviders={availableProviders}
            aiConfigured={aiConfigured}
            focus={focus}
            initialMode={initialMode}
            initialHintId={initialHintId}
            embedded
            // Opened on one specific find: this is a review errand, not
            // a records-work errand, so the scan and archive-search
            // cards stay out of it.
            reviewOnly={initialHintId != null}
            onApplied={(summary) => {
              if (summary.applied > 0) appliedRef.current = true;
            }}
          />
        </div>
      </div>
    </div>
  );
}
