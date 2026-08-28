"use client";

import { useEffect, useRef, useState } from "react";
import { DUTCH_MONTHS, parseDateParts } from "@/lib/date";

type Props = {
  value: string;
  onChange: (iso: string) => void;
  ariaLabel?: string;
};

type Parts = { day: string; month: string; year: string };

// text-base below md, like PersonDrawer's inputCls: sub-16px inputs make
// iOS Safari zoom the page on focus.
const fieldCls =
  "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-base md:text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";

function partsFromIso(iso: string): Parts {
  const p = parseDateParts(iso);
  return {
    day: p?.d ? String(p.d).padStart(2, "0") : "",
    month: p?.m ? String(p.m) : "",
    year: p?.y ? String(p.y) : "",
  };
}

function compose({ day, month, year }: Parts): string {
  if (!/^\d{4}$/.test(year)) return "";
  let iso = year;
  const m = Number(month);
  if (m >= 1 && m <= 12) {
    iso += `-${String(m).padStart(2, "0")}`;
    const d = Number(day);
    if (d >= 1 && d <= 31) {
      iso += `-${String(d).padStart(2, "0")}`;
    }
  }
  return iso;
}

export default function DateInput({ value, onChange, ariaLabel }: Props) {
  const [parts, setParts] = useState<Parts>(() => partsFromIso(value));
  const monthRef = useRef<HTMLSelectElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);
  const lastEmittedRef = useRef(value);

  // Re-sync when an external `value` change comes in that we didn't
  // originate (e.g. parent form reset). Skipping when value matches
  // what we just emitted prevents stomping in-flight user input.
  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    setParts(partsFromIso(value));
    lastEmittedRef.current = value;
  }, [value]);

  function update(next: Parts) {
    setParts(next);
    const iso = compose(next);
    lastEmittedRef.current = iso;
    onChange(iso);
  }

  const yearIncomplete =
    (parts.day !== "" || parts.month !== "") && !/^\d{4}$/.test(parts.year);
  const yearCls = yearIncomplete
    ? `${fieldCls} border-red-300 focus:border-red-400 focus:ring-red-100`
    : fieldCls;

  return (
    <div
      // minmax(0,…) + min-w-0 on the select: a plain 1fr track can't
      // shrink below the widest month name, so in a narrow container
      // the whole group used to overflow instead of compressing.
      className="grid grid-cols-[3rem_minmax(0,1fr)_4.5rem] gap-1.5"
      role="group"
      aria-label={ariaLabel}
    >
      <input
        inputMode="numeric"
        maxLength={2}
        placeholder="DD"
        aria-label="Dag"
        value={parts.day}
        onChange={(e) => {
          const day = e.target.value.replace(/\D/g, "").slice(0, 2);
          update({ ...parts, day });
          if (day.length === 2) monthRef.current?.focus();
        }}
        className={`${fieldCls} text-center`}
      />
      <select
        ref={monthRef}
        aria-label="Maand"
        value={parts.month}
        onChange={(e) => {
          const month = e.target.value;
          update({ ...parts, month });
          if (month) yearRef.current?.focus();
        }}
        className={`${fieldCls} min-w-0`}
      >
        <option value="">—</option>
        {DUTCH_MONTHS.map((name, i) => (
          <option key={name} value={String(i + 1)}>
            {name}
          </option>
        ))}
      </select>
      <input
        ref={yearRef}
        inputMode="numeric"
        maxLength={4}
        placeholder="YYYY"
        aria-label="Jaar"
        value={parts.year}
        onChange={(e) => {
          const year = e.target.value.replace(/\D/g, "").slice(0, 4);
          update({ ...parts, year });
        }}
        className={`${yearCls} text-center`}
      />
    </div>
  );
}
