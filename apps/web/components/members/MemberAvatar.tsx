"use client";

import { useState } from "react";

// A member's face — their photo when they have set one, and a coloured
// initial when they haven't.
//
// Extracted from ChangesList's ActorAvatar so the History feed, the
// member roster and the profile header all draw the same person the same
// way. The palette is a decision, not a default: a hue picked at random
// would give two members the same colour by luck and would change between
// sessions, so the colour is a hash of the user's id — stable across
// devices, and the same everywhere the person appears. All shades are
// -700 because white text on the -600 shades of amber, emerald, teal and
// sky lands between 3.2:1 and 4.1:1, under the 4.5:1 AA floor for text
// this small.

const AVATAR_COLORS = [
  "bg-rose-700",
  "bg-amber-700",
  "bg-emerald-700",
  "bg-sky-700",
  "bg-violet-700",
  "bg-teal-700",
];

export function avatarColor(userId: string | null): string {
  if (!userId) return "bg-neutral-500";
  return AVATAR_COLORS[hashToIndex(userId, AVATAR_COLORS.length)];
}

export function hashToIndex(seed: string, buckets: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % buckets;
}

export function MemberAvatar({
  userId,
  name,
  avatarUrl = null,
  size = "md",
  className = "",
}: {
  userId: string | null;
  /** Already resolved for display — this component never falls back to
   *  an email or an id, because neither belongs on screen. */
  name: string;
  /** Their photo, if they have set one. Falls back to initials. */
  avatarUrl?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  // Tracked by URL rather than as a boolean: after a member replaces a
  // photo the src changes, and a boolean would keep showing the fallback
  // for the new image because the old one had failed.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  const initial = (name.trim()[0] ?? "?").toUpperCase();
  const dimensions =
    size === "xl"
      ? "h-20 w-20 text-2xl"
      : size === "lg"
        ? "h-14 w-14 text-lg"
        : size === "sm"
          ? "h-7 w-7 text-[11px]"
          : "h-9 w-9 text-sm";
  const shared = `flex shrink-0 items-center justify-center rounded-full ${dimensions} ${className}`;

  if (avatarUrl && brokenUrl !== avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        title={name}
        aria-hidden
        onError={() => setBrokenUrl(avatarUrl)}
        className={`${shared} bg-neutral-100 object-cover`}
      />
    );
  }

  return (
    <span
      title={name}
      // Decorative: the name is always rendered beside it, so a screen
      // reader announcing the initial first is pure noise.
      aria-hidden
      className={`${shared} font-semibold uppercase text-white ${avatarColor(userId)}`}
    >
      {initial}
    </span>
  );
}
