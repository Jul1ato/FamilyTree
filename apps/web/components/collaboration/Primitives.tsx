"use client";
import type { ReactNode } from "react";
import { useLocale } from "@/lib/i18n/context";

export const quietButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-40";
export const primaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-40";
export const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-500 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/10 disabled:opacity-50";

const paths = {
  chat: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z",
  check: "m5 12 4 4L19 6",
  arrow: "M19 12H5m6-6-6 6 6 6",
  chevron: "m9 5 7 7-7 7",
  link: "M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l2-2",
  send: "m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13",
  inbox: "M4 4h16l2 12v4H2v-4L4 4Zm-2 12h6l2 3h4l2-3h6",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  close: "m6 6 12 12M6 18 18 6",
  group: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8h8v8H8z",
  plus: "M12 5v14M5 12h14",
  more: "M4 12h.01M12 12h.01M20 12h.01",
} as const;
export function Icon({
  name,
  className = "h-4 w-4",
}: {
  name: keyof typeof paths;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Avatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join("");
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-semibold text-stone-600"
    >
      {initials || "?"}
    </span>
  );
}
export function Time({ value }: { value: string }) {
  const { locale } = useLocale();
  const date = new Date(value);
  return (
    <time
      dateTime={value}
      title={date.toLocaleString(locale)}
      className="text-xs font-normal text-neutral-500"
      suppressHydrationWarning
    >
      {date.toLocaleDateString(locale, { day: "numeric", month: "short" })} ·{" "}
      {date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
    </time>
  );
}
export function EmptyState({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="px-6 py-14 text-center">
      <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800">
        <Icon name="chat" className="h-6 w-6" />
      </span>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-900">
        {title}
      </h2>
      <div className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-neutral-500">
        {children}
      </div>
    </div>
  );
}
export function Loading({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-6"
    >
      <span className="sr-only">{label}</span>
      {["w-3/4", "w-full", "w-1/2"].map((w) => (
        <div
          key={w}
          aria-hidden="true"
          className={`h-3 rounded-full bg-neutral-100 ${w}`}
        />
      ))}
    </div>
  );
}
