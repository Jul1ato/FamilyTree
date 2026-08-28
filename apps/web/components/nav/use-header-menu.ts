"use client";

import { useEffect, useRef, useState } from "react";

// Shared open/close + keyboard contract for the header's small dropdown
// menus (Beheer, account). Outside mousedown and Escape both close it —
// same idiom as AiModeMenu.tsx — but Escape also restores focus to the
// trigger, and arrow keys/Home/End move real DOM focus across the
// `[role="menuitem"]` elements inside the panel. Real focus rather than
// an activeIdx highlight, because the items themselves are links and a
// form submit button — moving focus onto them gives Enter-activates and
// native form submission for free.
export function useHeaderMenu() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const items = () =>
      Array.from(
        containerRef.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"]'
        ) ?? []
      );

    // pointerdown, not mousedown: on iOS a touch that starts a scroll
    // never synthesizes mouse events, so a mousedown listener leaves the
    // menu hanging open over content moving behind it.
    const onDown = (e: PointerEvent) => {
      const node = containerRef.current;
      if (node && !node.contains(e.target as Node)) setOpen(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key === "Tab") {
        setOpen(false);
        return;
      }
      const list = items();
      if (!list.length) return;
      const active = document.activeElement;
      const idx = list.indexOf(active as HTMLElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        list[(idx + 1 + list.length) % list.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        list[(idx - 1 + list.length) % list.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        list[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        list[list.length - 1]?.focus();
      }
    };

    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function focusFirstItem() {
    const list = containerRef.current?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]'
    );
    list?.[0]?.focus();
  }

  function focusLastItem() {
    const list = containerRef.current?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]'
    );
    if (list?.length) list[list.length - 1]?.focus();
  }

  function onTriggerKeyDown(e: React.KeyboardEvent) {
    if (open) return;
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(true);
      requestAnimationFrame(focusFirstItem);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      requestAnimationFrame(focusLastItem);
    }
  }

  return { open, setOpen, containerRef, triggerRef, onTriggerKeyDown };
}
