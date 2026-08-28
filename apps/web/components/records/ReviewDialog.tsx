"use client";

import { useCallback, useEffect, useId, useRef, type ReactNode } from "react";
import { useT } from "@/lib/i18n/context";
import { Dialog } from "@/components/ui/Dialog";

// The review experience as its own dialog, opened over whichever host
// (the standalone /records page, or RecordsOverlay's own dialog on the
// tree) is showing the finds inbox underneath it.
//
// Shell concerns (portal, backdrop, focus in/restore, body scroll lock,
// mobile fullscreen treatment) live in components/ui/Dialog now —
// layer="top" is the old z-[100]: above a hosting RecordsOverlay (z-50)
// and below the photo lightbox (z-[200]).
//
// Two pieces deliberately stay local:
// - Escape in the CAPTURE phase with stopPropagation. RecordsOverlay's
//   dismissal listens bubble-phase on `document`, so without capture one
//   press would close both dialogs at once; with it, the first Escape
//   closes this one (stopPropagation also silences the Dialog shell's
//   own bubble-phase Escape for both layers) and the second closes the
//   overlay behind it.
// - The hand-written Tab trap, copied from ReunionOverlay/the photo
//   Lightbox — the Dialog shell doesn't trap Tab.

export function ReviewDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // After the Dialog shell focuses its panel, land focus on Close.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const close = useCallback(() => onClose(), [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  function trapTab(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const focusables = panelRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (!focusables || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      mobile="fullscreen"
      size="3xl"
      layer="top"
      labelledBy={titleId}
      panelClassName="text-sm"
    >
      <div
        ref={panelRef}
        onKeyDown={trapTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
          <div id={titleId} className="text-base font-semibold">
            {title}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            className="text-xs text-neutral-500 hover:text-neutral-900"
          >
            {t("shareBranchClose")}
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">{children}</div>
      </div>
    </Dialog>
  );
}
