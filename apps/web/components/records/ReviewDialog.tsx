"use client";

import { useCallback, useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n/context";

// The review experience as its own dialog, opened over whichever host
// (the standalone /records page, or RecordsOverlay's own dialog on the
// tree) is showing the finds inbox underneath it.
//
// The a11y contract is copied wholesale from the two places in this app
// that already get it right — ReunionOverlay and the photo Lightbox in
// PhotoGallerySection.tsx: a portal (so this never becomes a descendant
// of a scroll container that isn't its own), focus moved in and restored
// on close, the body scroll-locked, a hand-written Tab trap, and —
// non-negotiable when this can be nested inside RecordsOverlay — Escape
// handled in the CAPTURE phase with stopPropagation. RecordsOverlay's
// own Escape listener is bubble-phase on `document`, so without capture
// one press would close both dialogs at once; with it, the first Escape
// closes this one and the second closes the overlay behind it.
//
// z-[100]: a new rung between the modal layer (z-50, where RecordsOverlay
// itself lives) and the photo lightbox (z-[200]) — this must sit above a
// hosting RecordsOverlay and below nothing that can legitimately stack
// over records review.
//
// Deliberately records-local rather than a generic components/ui/Dialog:
// seven dialogs in this codebase are each hand-rolled with small
// variations, and unifying them is a separate refactor with its own
// regression surface. This component is the natural extraction point if
// that is ever worth doing.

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

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => previouslyFocused?.focus?.();
  }, []);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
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

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-neutral-900/40 p-4"
      onClick={close}
      role="presentation"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={trapTab}
        // Portal events propagate through the REACT tree, not the DOM
        // tree, so a click inside this panel would also reach the
        // backdrop's onClick above — and, when nested, RecordsOverlay's
        // own backdrop below that. stopPropagation here is load-bearing
        // twice over.
        onClick={(e) => e.stopPropagation()}
        className="flex h-[92vh] w-full max-w-3xl flex-col rounded bg-white text-sm shadow-xl"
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
    </div>,
    document.body
  );
}
