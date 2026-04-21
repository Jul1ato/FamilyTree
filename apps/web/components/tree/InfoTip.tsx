"use client";

import { useState } from "react";

// Small ⓘ circle that shows an explanation on hover or focus. Used for
// control labels that need a one-liner of context without cluttering the
// UI. CSS-only would be simpler, but a state-driven tooltip lets us
// position it consistently without clipping inside overflow:hidden
// containers like the sidebar.

interface Props {
  text: string;
  // Where the tooltip box sits relative to the icon. "right" is the
  // default and what the sidebar uses.
  side?: "right" | "bottom";
}

export function InfoTip({ text, side = "right" }: Props) {
  const [open, setOpen] = useState(false);

  const posCls =
    side === "bottom"
      ? "left-1/2 top-full mt-1 -translate-x-1/2"
      : "left-full top-1/2 ml-2 -translate-y-1/2";

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <button
        type="button"
        tabIndex={0}
        aria-label="More information"
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-neutral-500 text-[10px] font-semibold text-neutral-400 hover:border-neutral-300 hover:text-neutral-200"
      >
        i
      </button>
      {open ? (
        <span
          role="tooltip"
          className={`pointer-events-none absolute z-20 w-56 rounded bg-neutral-800 p-2 text-[11px] font-normal leading-snug text-neutral-100 shadow-lg ring-1 ring-neutral-700 ${posCls}`}
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}
