"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

// The app's one modal shell. Before this, the `fixed inset-0 …` overlay
// pattern was copy-pasted across ~11 dialogs, none of which had a phone
// treatment. This component keeps the desktop look those call sites
// already had (centered panel, dim backdrop) and gives every one of them
// a mobile presentation for free:
//
//   mobile="sheet"       bottom sheet below md — short confirms, forms
//   mobile="fullscreen"  edge-to-edge below md — dense workspaces
//   mobile="center"      the old behaviour everywhere
//
// Sizing is dvh, never vh: on iOS, vh resolves against the URL-bar-
// retracted viewport, so a 92vh panel with the bar showing hangs its
// bottom row under the browser chrome (the old records dialogs did
// exactly this).
//
// The portal to document.body is load-bearing, not tidiness: several of
// these dialogs render from inside PersonDrawer, which below md is a
// `fixed` bottom sheet. A `fixed` descendant of a transformed/filtered
// ancestor sizes against that ancestor instead of the viewport (the iOS
// containing-block trap); portaling out sidesteps the whole bug class.

// Sizes name the Tailwind max-w token directly — these are the widths
// the pre-migration dialogs actually used.
type DialogSize = "sm" | "md" | "lg" | "3xl" | "5xl";
type DialogMobile = "sheet" | "fullscreen" | "center";

// Literal class maps — Tailwind only sees classes written out in full.
const SIZE_ANY: Record<DialogSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  "3xl": "max-w-3xl",
  "5xl": "max-w-5xl",
};
const SIZE_MD_UP: Record<DialogSize, string> = {
  sm: "md:max-w-sm",
  md: "md:max-w-md",
  lg: "md:max-w-lg",
  "3xl": "md:max-w-3xl",
  "5xl": "md:max-w-5xl",
};

const BACKDROP: Record<DialogMobile, string> = {
  center: "items-center justify-center p-4",
  sheet: "items-end justify-center md:items-center md:p-4",
  fullscreen: "items-stretch justify-center md:items-center md:p-4",
};

function panelCls(mobile: DialogMobile, size: DialogSize): string {
  const base =
    "relative flex min-h-0 w-full flex-col bg-white shadow-xl focus:outline-none";
  if (mobile === "center") {
    return `${base} ${SIZE_ANY[size]} max-h-[85dvh] overflow-y-auto overscroll-contain rounded-lg`;
  }
  if (mobile === "sheet") {
    return `${base} ${SIZE_MD_UP[size]} ft-sheet-in max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-2xl pb-safe md:rounded-lg md:pb-0`;
  }
  // fullscreen: children own their scrolling (header + flex-1 body), so
  // the panel clips. 92dvh at md+ matches what the records dialogs
  // rendered before the migration.
  return `${base} ${SIZE_MD_UP[size]} h-dvh overflow-hidden rounded-none pb-safe pt-safe md:h-[92dvh] md:rounded-lg md:pb-0 md:pt-0`;
}

export function Dialog({
  open,
  onClose,
  size = "md",
  mobile = "sheet",
  layer = "base",
  labelledBy,
  panelClassName,
  children,
}: {
  open: boolean;
  /** Called for Escape and backdrop taps; the caller decides what
   * dismissal means (usually "cancel"). */
  onClose: () => void;
  size?: DialogSize;
  mobile?: DialogMobile;
  /** "top" stacks above another open Dialog (z-[100] vs z-50) — the
   * records ReviewDialog opens over the RecordsOverlay this way. */
  layer?: "base" | "top";
  labelledBy?: string;
  /** Extra classes on the panel for call-site-specific tweaks. */
  panelClassName?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Latest-onClose ref so the document-level listeners below never hold
  // a stale callback; written in an effect (not during render) per the
  // react-hooks/refs rule.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Focus the panel on open, restore on close; Escape dismisses. The
  // keydown listener is document-level so it works before anything
  // inside has been focused.
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (prev instanceof HTMLElement) prev.focus();
    };
  }, [open]);

  // Body scroll lock. Plain overflow:hidden is enough here: on the /t
  // pages the document doesn't scroll anyway (the tree layout scrolls an
  // inner pane), so the iOS position:fixed body-lock circus is not
  // needed — don't "upgrade" this without a reproduced bug.
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`fixed inset-0 ${layer === "top" ? "z-[100]" : "z-50"} flex bg-neutral-900/40 ${BACKDROP[mobile]}`}
      // pointerdown on the backdrop element itself (never a document
      // listener): a press that starts inside the panel and slides out
      // must not dismiss, and e.target === e.currentTarget guarantees
      // the press began on the backdrop.
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`${panelCls(mobile, size)}${panelClassName ? ` ${panelClassName}` : ""}`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
