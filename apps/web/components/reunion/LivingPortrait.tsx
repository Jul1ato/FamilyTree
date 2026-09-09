"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./useReducedMotion";

// Layer 0: a photograph that is never quite still.
//
// This is the baseline every other face layer degrades back to, so it has
// to be good on its own rather than a placeholder — and it has to cost
// nothing. Everything here is CSS transforms, one data-URI grain texture
// and about thirty lines of pointer maths. No dependency, no GPU model,
// no network call, and it works on a ten-year-old phone.
//
// Three motions, deliberately at unrelated periods so they never sync
// into a visible loop:
//   * a 47s Ken Burns drift (globals.css)
//   * a 5.5s breath (globals.css)
//   * a spring-damped parallax that follows the pointer (here — CSS
//     cannot read a mouse position)
//
// The restraint is the aesthetic. A photograph that moves a little reads
// as presence; one that moves a lot reads as a novelty filter, and the
// whole feature is judged on which of those it looks like.

/** Base-64 monochrome noise. Inlined so it costs no request and no CSP hole. */
const GRAIN =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3"/><feColorMatrix type="saturate" values="0"/></filter><rect width="120" height="120" filter="url(#n)" opacity="0.5"/></svg>`
  );

/** How far the portrait leans towards the pointer, in pixels. */
const PARALLAX_PX = 14;
/** Spring constant. Low enough that a flicked mouse doesn't snap the face. */
const EASE = 0.06;

export function LivingPortrait({
  src,
  colorSrc,
  alt,
  speaking = false,
  bloom = false,
  children,
  faceReady,
}: {
  src: string | null;
  /** The colourised derivative, when one exists (Phase D). */
  colorSrc?: string | null;
  alt: string;
  /** Bound to the speech engine — lights the portrait while a reply plays. */
  speaking?: boolean;
  /**
   * Release the colour bloom.
   *
   * Held by the caller rather than started on mount, because the bloom is
   * timed to a thing that happens on the network: the greeting landing.
   * A fixed CSS delay looks right on a fast reply and finishes into an
   * empty room on a slow one — the portrait comes back to life several
   * seconds before anyone speaks, which is precisely the beat the whole
   * entrance exists to hit.
   */
  bloom?: boolean;
  /** Rendered inside the frame: the moving portrait or the 3D head. */
  children?: React.ReactNode;
  faceReady?: boolean;
}) {
  const reduced = useReducedMotion();
  const frameRef = useRef<HTMLDivElement>(null);
  // Whether the child (a <video>, say) has taken over the frame. When it
  // has, the still image stays mounted underneath rather than unmounting
  // — that is what makes a mid-sentence stream failure a downgrade
  // instead of a black rectangle.
  const hasLiveFace = !!children && (faceReady ?? true);

  useEffect(() => {
    if (reduced) return;
    const frame = frameRef.current;
    if (!frame) return;

    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let raf = 0;

    const onMove = (e: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = ((e.clientX / w) * 2 - 1) * PARALLAX_PX;
      targetY = ((e.clientY / h) * 2 - 1) * PARALLAX_PX;
    };

    const tick = () => {
      x += (targetX - x) * EASE;
      y += (targetY - y) * EASE;
      frame.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      raf = window.requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.cancelAnimationFrame(raf);
      frame.style.transform = "";
    };
  }, [reduced]);

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
      {/* Sepia wash behind everything — the room the portrait hangs in. */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 50% 36%, #3a2f26 0%, #241d18 45%, #100c09 100%)",
        }}
      />

      <div ref={frameRef} className="relative h-full w-full will-change-transform">
        <div className="ft-reunion-drift absolute inset-0">
          <div className="ft-reunion-breathe absolute inset-0">
            {src ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={alt}
                  draggable={false}
                  className={[
                    "absolute inset-0 h-full w-full select-none object-contain",
                    hasLiveFace ? "opacity-0" : "opacity-100",
                    "transition-opacity duration-700",
                  ].join(" ")}
                />
                {/* The bloom. The colourised layer sits on top and fades
                    in as the greeting arrives — the literal image of
                    coming back to life. Mounted only once the caller
                    releases it, so the fade begins on the reply rather
                    than on a stopwatch. Under reduced motion it is simply
                    already there (globals.css).

                    The wrapper is what hides it while a moving face is
                    up, rather than unmounting the image: an animation
                    plays from the start every time its element mounts, so
                    unmounting here meant that every stream drop — a
                    provider failure, the five-minute stop, an idle close —
                    replayed the whole resurrection beat over the face,
                    mid-conversation. Opacity on the wrapper and not on the
                    image itself, because the image's own opacity belongs
                    to the animation and its `both` fill would win. */}
                {colorSrc && bloom ? (
                  <div
                    aria-hidden="true"
                    className={[
                      "absolute inset-0 transition-opacity duration-700",
                      hasLiveFace ? "opacity-0" : "opacity-100",
                    ].join(" ")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={colorSrc}
                      alt=""
                      draggable={false}
                      className="ft-reunion-bloom absolute inset-0 h-full w-full select-none object-contain"
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <NoPortrait name={alt} />
            )}
            {children}
          </div>
        </div>
      </div>

      {/* Warmth that rises while a reply is being spoken. Not a mouth —
          a still photograph pretending to talk IS the uncanny valley;
          a photograph that glows while a voice speaks is not. */}
      {speaking ? (
        <div
          aria-hidden="true"
          className="ft-reunion-speaking pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at 50% 38%, rgba(255,214,160,0.5) 0%, rgba(255,196,120,0.12) 38%, transparent 68%)",
            mixBlendMode: "screen",
          }}
        />
      ) : null}

      {/* Grain, then vignette. Order matters: the vignette must darken
          the grain too, or the corners sparkle. */}
      <div
        aria-hidden="true"
        className="ft-reunion-grain pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: `url("${GRAIN}")`, backgroundRepeat: "repeat" }}
      />
      {/* Deep enough to carry a full-viewport stage: when the 3D head is
          up, the renderer paints the entire frame in its one flat room
          tone, and this gradient is the only thing that turns that wall
          into a spotlight. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 50% 38%, transparent 30%, rgba(0,0,0,0.5) 66%, rgba(0,0,0,0.92) 100%)",
        }}
      />
    </div>
  );
}

/**
 * Initials, for the frame with nothing in it.
 *
 * First and last word only — Dutch tussenvoegsels ("van", "de") are
 * skipped by taking the ends rather than every word, so
 * "Jacobus van Haaster" is JH rather than JVH.
 */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

/**
 * No photograph in the archive. Not an error — an absence, drawn.
 *
 * This is not the edge case it looks like: most people in most archives
 * left no picture, so for the great majority of ancestors THIS is the
 * scene. It therefore has to be composed rather than merely handled, and
 * it has to hold a full-screen stage — which the original fixed 160px
 * circle did not, reading as a dot marooned in a void on any display
 * bigger than a laptop.
 *
 * Sized in viewport units so it scales with the room it hangs in, two
 * rings rather than one (a single hairline circle reads as a missing
 * image; concentric rings read as a frame), and the initials at the
 * threshold of visibility inside — enough to say whose absence this is,
 * not enough to become a monogram logo.
 */
function NoPortrait({ name }: { name: string }) {
  const initials = initialsOf(name);
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div
        className="relative flex items-center justify-center rounded-full"
        style={{ width: "min(34vh, 300px)", height: "min(34vh, 300px)" }}
      >
        <div
          aria-hidden="true"
          className="ft-reunion-halo absolute inset-0 rounded-full border border-amber-200/20"
          style={{
            background:
              "radial-gradient(circle at 50% 38%, rgba(255,225,190,0.11) 0%, rgba(255,214,160,0.035) 55%, transparent 73%)",
          }}
        />
        <div
          aria-hidden="true"
          className="absolute rounded-full border border-amber-200/10"
          style={{ inset: "-7%" }}
        />
        {initials ? (
          <span
            aria-hidden="true"
            className="select-none font-serif text-amber-100/[0.13]"
            style={{
              fontSize: "min(12vh, 104px)",
              lineHeight: 1,
              letterSpacing: "0.08em",
            }}
          >
            {initials}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Which image the stage should open on.
 *
 * The avatar is the face on the card and the obvious first choice, but it
 * is often a 256px crop uploaded years ago, and this is a full-screen
 * stage — a 1600px gallery photograph beats it every time. So: avatar
 * first, and swap to the first gallery photograph if the avatar turns out
 * to be small once it has actually loaded.
 */
export function usePortraitSource(
  avatarUrl: string | null,
  galleryUrl: string | null
): string | null {
  const [source, setSource] = useState<string | null>(avatarUrl ?? galleryUrl);

  useEffect(() => {
    setSource(avatarUrl ?? galleryUrl); // eslint-disable-line react-hooks/set-state-in-effect
    if (!avatarUrl || !galleryUrl) return;
    if (typeof Image === "undefined") return;
    const probe = new Image();
    let cancelled = false;
    probe.onload = () => {
      if (!cancelled && probe.naturalWidth < 800) setSource(galleryUrl);
    };
    // An avatar_path can outlive the object it names — a storage file
    // deleted out from under the row, or a 403. Without this the probe
    // simply never resolves, the source stays pinned to a URL that will
    // render a broken-image box across the whole stage, and the gallery
    // photograph AND its colourisation are both thrown away for a file
    // that does not exist.
    probe.onerror = () => {
      if (!cancelled) setSource(galleryUrl);
    };
    probe.src = avatarUrl;
    return () => {
      cancelled = true;
      probe.onload = null;
      probe.onerror = null;
    };
  }, [avatarUrl, galleryUrl]);

  return source;
}
