"use client";

import { useCallback, useSyncExternalStore } from "react";

// The app's first reduced-motion hook.
//
// CSS handles most of it (globals.css zeroes every ft-reunion-* keyframe
// under the same query), but the portrait's pointer parallax is written
// in JavaScript and CSS cannot switch that off. This is the same query,
// read from the other side.
//
// useSyncExternalStore rather than useState + useEffect: a media query IS
// an external store, and subscribing to one by setting state inside an
// effect causes a cascading render on every mount — which for this hook
// means one extra full re-render of a full-screen animated scene.
//
// The `typeof window.matchMedia === "function"` guard is not paranoia:
// jsdom has no matchMedia, and every component test that mounts this
// would otherwise throw. TreeCanvas.tsx carries the same guard.

const QUERY = "(prefers-reduced-motion: reduce)";

function hasMatchMedia(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

export function useReducedMotion(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (!hasMatchMedia()) return () => {};
    const query = window.matchMedia(QUERY);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return useSyncExternalStore(
    subscribe,
    () => (hasMatchMedia() ? window.matchMedia(QUERY).matches : false),
    // Server snapshot: assume motion is fine. The client corrects it on
    // hydration, and guessing "reduce" would flash a static portrait at
    // everyone before the real answer arrived.
    () => false
  );
}
