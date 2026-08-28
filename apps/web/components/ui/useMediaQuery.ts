"use client";

import { useCallback, useSyncExternalStore } from "react";

// Generalisation of components/reunion/useReducedMotion.ts — a media
// query IS an external store, so useSyncExternalStore subscribes to it
// without the mount-time state cascade of the useState+useEffect shape.
//
// Two distinct signals, used for two distinct kinds of decision:
//
// - Layout follows WIDTH. MOBILE_LAYOUT_QUERY mirrors Tailwind's `md:`
//   boundary exactly, so a JS layout decision (mount a sheet, cap DOM
//   cards) can never disagree with the CSS that styles it. `pointer:
//   coarse` would be wrong here — an iPad in landscape is coarse but fits
//   the desktop layout fine.
// - Input behaviour follows the POINTER. Inside an event handler prefer
//   the event's own `e.pointerType === "touch"`; useIsCoarsePointer() is
//   for render-time choices where no event exists (fat hit targets,
//   always-visible touch affordances).
//
// The matchMedia guard is load-bearing: jsdom has no matchMedia and every
// component test mounting a consumer would otherwise throw. The server
// snapshot is `false` (desktop): the hook only ever gates things invisible
// at first paint, so hydration cannot flash.

function hasMatchMedia(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!hasMatchMedia()) return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query]
  );

  return useSyncExternalStore(
    subscribe,
    () => (hasMatchMedia() ? window.matchMedia(query).matches : false),
    () => false
  );
}

/** Below Tailwind's `md:` breakpoint — the phone/narrow layout band. */
export const MOBILE_LAYOUT_QUERY = "(max-width: 767px)";

/** Event-time check with no render involved ("close the other panel
 * when opening this one on mobile"). Guarded for jsdom, where
 * matchMedia doesn't exist — false there, same as the server snapshot. */
export function matchesMobileLayout(): boolean {
  return hasMatchMedia() && window.matchMedia(MOBILE_LAYOUT_QUERY).matches;
}

export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_LAYOUT_QUERY);
}

export function useIsCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)");
}
