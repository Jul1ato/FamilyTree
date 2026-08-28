"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface PremiumSelectOption<V extends string> {
  value: V;
  label: string;
  description?: string;
}

interface PremiumSelectProps<V extends string> {
  value: V;
  onChange: (next: V) => void;
  options: PremiumSelectOption<V>[];
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  align?: "start" | "end";
}

const VIEWPORT_MARGIN = 12;
const MENU_GAP = 6;

export function PremiumSelect<V extends string>({
  value,
  onChange,
  options,
  disabled,
  ariaLabel,
  className,
  align = "start",
}: PremiumSelectProps<V>) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const [activeIdx, setActiveIdx] = useState<number>(-1);

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const buttonId = useId();
  const menuId = useId();

  const selectedIdx = options.findIndex((o) => o.value === value);
  const selected = selectedIdx >= 0 ? options[selectedIdx] : undefined;

  const measure = useCallback(() => {
    const el = buttonRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const measuredWidth = menuRef.current?.offsetWidth ?? 0;
    const minWidth = Math.max(r.width, 160);
    const width = Math.max(measuredWidth, minWidth);
    const desiredLeft = align === "end" ? r.right - width : r.left;
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, desiredLeft),
      vw - width - VIEWPORT_MARGIN
    );
    const top = r.bottom + MENU_GAP;
    setPos({ left, top, width });
  }, [align]);

  // Re-measure once the menu is in the DOM so its actual width informs
  // clamping (matters when description text makes a row wider than the
  // trigger). Without this pass the menu could overflow the viewport
  // edge by a few pixels on narrow screens.
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);

  useEffect(() => {
    if (!open) return;
    const onScroll = () => measure();
    const onResize = () => measure();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, measure]);

  useEffect(() => {
    if (!open) return;
    // pointerdown so a scroll-starting touch on phones also closes it.
    const onDocDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (buttonRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(options.length - 1, (i < 0 ? -1 : i) + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) =>
          Math.max(0, (i < 0 ? options.length : i) - 1)
        );
      } else if (e.key === "Enter" || e.key === " ") {
        if (activeIdx >= 0 && activeIdx < options.length) {
          e.preventDefault();
          const opt = options[activeIdx];
          onChange(opt.value);
          setOpen(false);
          buttonRef.current?.focus();
        }
      } else if (e.key === "Home") {
        e.preventDefault();
        setActiveIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setActiveIdx(options.length - 1);
      }
    };
    document.addEventListener("pointerdown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, options, activeIdx, onChange]);

  const handleOpen = () => {
    if (disabled) return;
    setActiveIdx(selectedIdx);
    setOpen(true);
  };

  const handleToggle = () => {
    if (open) setOpen(false);
    else handleOpen();
  };

  const triggerClass = [
    "inline-flex items-center justify-between gap-2 rounded-md border bg-white px-2.5 py-1 text-xs text-neutral-700 transition-colors",
    "border-neutral-200 hover:border-neutral-400 hover:bg-neutral-50",
    "focus:outline-none focus-visible:border-neutral-700 focus-visible:ring-1 focus-visible:ring-neutral-300",
    "disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-neutral-200 disabled:hover:bg-white",
    className ?? "",
  ].join(" ");

  return (
    <>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            handleOpen();
          }
        }}
        className={triggerClass}
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <Chevron open={open} />
      </button>
      {open ? (
        <ul
          ref={menuRef}
          id={menuId}
          role="listbox"
          aria-labelledby={buttonId}
          tabIndex={-1}
          style={
            pos
              ? {
                  position: "fixed",
                  left: pos.left,
                  top: pos.top,
                  minWidth: pos.width,
                }
              : { position: "fixed", visibility: "hidden" }
          }
          className="z-50 max-h-[60vh] overflow-auto rounded-md border border-neutral-200 bg-white py-1 text-xs text-neutral-700 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5"
        >
          {options.map((opt, i) => {
            const isSelected = opt.value === value;
            const isActive = i === activeIdx;
            // Active (hover/keyboard) trumps selected so the cursor is
            // always the most visible cue. Selected gets a subtle tint
            // and a darker label so it still reads as "current" when
            // the cursor moves elsewhere.
            const bg = isActive
              ? "bg-neutral-100"
              : isSelected
                ? "bg-neutral-50"
                : "";
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIdx(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
                className={["cursor-pointer px-2.5 py-1.5", bg].join(" ")}
              >
                <span
                  className={[
                    "block truncate",
                    isSelected ? "font-medium text-neutral-900" : "",
                  ].join(" ")}
                >
                  {opt.label}
                </span>
                {opt.description ? (
                  <span className="mt-0.5 block text-[11px] leading-snug text-neutral-500">
                    {opt.description}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      width="10"
      height="10"
      viewBox="0 0 10 10"
      className={[
        "shrink-0 text-neutral-400 transition-transform",
        open ? "rotate-180" : "",
      ].join(" ")}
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
