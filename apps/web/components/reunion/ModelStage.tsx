"use client";

import { useEffect, useRef, useState } from "react";

// Layer 3: the true 3D head (Weerzien Phase E).
//
// A LAM gaussian-splat avatar — generated offline from the person's
// portrait (docs/plans/reunion-3d-spike.md), stored per person, served
// through /api/models — rendered by the LAM web SDK inside exactly the
// frame the photograph occupied. The SDK is the one runtime dependency
// this feature ever added, and it is imported HERE, dynamically, so its
// four megabytes cost nothing until a tree actually turns 3D mode on.
//
// Contract with the ladder (same as StreamStage's): any failure — load,
// WebGL context loss, a watchdog timeout — calls `onFail` exactly once,
// the caller drops this layer, and LivingPortrait's photograph is still
// underneath. Failure is a downgrade, never a black rectangle.
//
// The idle motion is LAM's ARKit blendshape loop (a public JSON, from
// the Apache-2.0 LAM_WebRender sample). While a reply is being spoken we
// overlay a synthetic jaw cycle on top of it — deliberately the same
// "suggestion of speech" register as the portrait's glow, not real
// lip-sync: the browser-voice fallback produces no analysable audio at
// all, so amplitude-driven sync would be a sometimes-feature. One
// register, always available, honest about being a portrayal.

/** Everything the SDK needs is inside the artifact ZIP except this. */
const IDLE_EXPRESSION_URL = "/reunion/idle-expression.json";
/** A model that hasn't drawn in this long is not going to. */
const LOAD_WATCHDOG_MS = 120_000;
/** The offline yaw sweep verified ±43°; breakup starts near 50°. */
const YAW_CLAMP_RAD = 0.75;
/**
 * Where the camera comes to rest, as a fraction of the SDK's own default
 * distance. The default frames the entire splat cloud — head, bust and
 * the empty air the prune faded out — so the face reads as distant. 0.55
 * fills the stage with the head while keeping the shoulders in frame at
 * every verified yaw; the visitor can still zoom out to 1.5×. The stage
 * is the full viewport (ReunionScene), so the head this frames is
 * life-size or better on a desktop display — that is the point.
 *
 * Calibrated on a wide (16:9-ish) stage. The SDK's default framing
 * swells the head as the window narrows — on a near-square window 0.55
 * made the face span two-thirds of the screen and collide with the
 * conversation — so the dolly eases off toward SQUARE_DOLLY as the
 * stage's aspect ratio falls (screenshots of 2026-08-31).
 */
const DEFAULT_DOLLY = 0.55;
const SQUARE_DOLLY = 0.8;
/** Aspect ratios ≥ this get DEFAULT_DOLLY... */
const WIDE_ASPECT = 1.7;
/** ...and ≤ this get SQUARE_DOLLY, interpolating linearly between. */
const SQUARE_ASPECT = 1.05;
/**
 * How far the canvas is lifted, in % of the stage height. The SDK centres
 * the splat cloud — whose midpoint is the neck — so unlifted, the face
 * sits at ~60% down the viewport, straight into the conversation's band
 * (calibrated on Dirk's 2026-08-31 screenshots). The lift puts the eyes
 * on the portrait line (~38%) and the chin clear of the caption; squarer
 * stages frame the face lower after the dolly backs off, so they lift
 * less, on the same aspect interpolation as the dolly.
 */
const WIDE_LIFT_PCT = 32;
const SQUARE_LIFT_PCT = 24;

/** 0 = wide stage, 1 = square-or-narrower, linear in between. */
function stageSquareness(width: number, height: number): number {
  const aspect = width / Math.max(1, height);
  return Math.min(
    1,
    Math.max(0, (WIDE_ASPECT - aspect) / (WIDE_ASPECT - SQUARE_ASPECT))
  );
}

interface IdleExpression {
  names: string[];
  frames: { weights: number[] }[];
}

// The sample "idle" loop is captured from a talking-avatar demo: its
// mouth channels carry actual speech (jawOpen peaks at 0.30,
// mouthLowerDown at 0.91). Played verbatim it makes the head mouth
// silent words the whole session — so every mouth channel is pinned to
// zero and the face rests at the photograph's own expression, with
// blinks and brow motion left as the sign of life. The synthetic jaw
// overlay below is then the only thing that ever opens the mouth, and
// only while a reply is actually being voiced.
const MOUTH_CHANNEL = /^(jaw|mouth|cheek|tongue)/;

export function ModelStage({
  src,
  speaking,
  onReady,
  onFail,
}: {
  /** Stable proxy URL of the artifact ZIP (/api/models/...). */
  src: string;
  /** True while a reply is being voiced — drives the jaw overlay. */
  speaking: boolean;
  onReady?: () => void;
  onFail: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const speakingRef = useRef(speaking);
  const [ready, setReady] = useState(false);
  // Measured once at mount, like the dolly at init: a mid-session window
  // resize re-fits the SDK's canvas anyway, and chasing it here would
  // re-animate the whole composition under the visitor.
  const [lift] = useState(() => {
    if (typeof window === "undefined") return WIDE_LIFT_PCT;
    const s = stageSquareness(window.innerWidth, window.innerHeight);
    return WIDE_LIFT_PCT + (SQUARE_LIFT_PCT - WIDE_LIFT_PCT) * s;
  });

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let dead = false;
    let renderer: { dispose?: () => void } | null = null;
    let failed = false;
    const fail = () => {
      if (dead || failed) return;
      failed = true;
      onFail();
    };
    let watchdog = window.setTimeout(fail, LOAD_WATCHDOG_MS);
    const noteProgress = () => {
      if (dead || failed) return;
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(fail, LOAD_WATCHDOG_MS);
    };
    // getInstance resolves before addSplatScene finishes. Only the SDK's
    // final loadProgress callback proves the splats have actually loaded.
    let finishLoading: (() => void) | undefined;
    const loaded = new Promise<void>((resolve) => { finishLoading = resolve; });

    let idle: IdleExpression | null = null;
    let idleMouth: boolean[] = [];
    const start = performance.now() / 1000;

    // The SDK polls this every frame. Idle loop (mouth silenced — see
    // MOUTH_CHANNEL) plus, while speaking, a two-frequency jaw cycle
    // (the frequencies are unrelated so the mouth never settles into a
    // visible metronome).
    const getExpressionData = () => {
      const out: Record<string, number> = {};
      if (idle && idle.frames.length > 0) {
        const t = performance.now() / 1000 - start;
        const frame =
          Math.floor(t * 30) % idle.frames.length;
        idle.names.forEach((name, i) => {
          out[name] = idleMouth[i]
            ? 0
            : idle!.frames[frame]?.weights[i] ?? 0;
        });
      }
      if (speakingRef.current) {
        const t = performance.now() / 1000;
        const cycle =
          Math.max(0, Math.sin(t * 9.1)) * (0.55 + 0.45 * Math.sin(t * 1.7));
        out.jawOpen = Math.max(out.jawOpen ?? 0, 0.06 + 0.3 * cycle);
      }
      return out;
    };

    (async () => {
      try {
        const [mod, idleRes] = await Promise.all([
          import("gaussian-splat-renderer-for-lam"),
          fetch(IDLE_EXPRESSION_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        if (dead) return;
        if (idleRes && Array.isArray(idleRes.names)) {
          idle = idleRes as IdleExpression;
          idleMouth = idle.names.map((n) => MOUTH_CHANNEL.test(n));
        }

        renderer = await (
          mod as {
            GaussianSplatRenderer: {
              getInstance: (
                el: HTMLDivElement,
                path: string,
                opts: Record<string, unknown>
              ) => Promise<{ dispose?: () => void }>;
            };
          }
        ).GaussianSplatRenderer.getInstance(container, src, {
          getChatState: () => (speakingRef.current ? "Responding" : "Idle"),
          getExpressionData,
          downloadProgress: noteProgress,
          loadProgress: (progress: number) => {
            noteProgress();
            if (progress === 1) finishLoading?.();
          },
          // The exact tone of LivingPortrait's radial-gradient centre, so
          // the canvas sits invisibly in the stage it covers; the frame's
          // own vignette darkens the corners above us.
          backgroundColor: "0x3a2f26",
          alpha: 1.0,
        });
        if (dead || failed) {
          renderer?.dispose?.();
          return;
        }
        // The SDK's getInstance swallows its own failures (catch →
        // console.error → resolves undefined) — a blocked worker, a bad
        // zip, a WebGL refusal all come back as `undefined`, not as a
        // rejection. Treat that as the failure it is, or the stage stays
        // empty with the photograph already faded out underneath.
        if (!renderer) {
          console.warn("[ModelStage] renderer init returned nothing");
          window.clearTimeout(watchdog);
          fail();
          return;
        }

        // The one-shot head is only trustworthy near the photographed
        // angle: clamp the orbit to the offline-verified cone. The SDK
        // doesn't expose its controls in options, so reach in after init
        // — and tolerate never finding them (an unclamped camera is a
        // lesser failure than no face).
        let tries = 0;
        const clamp = () => {
          if (dead) return;
          const r = renderer as unknown as {
            controls?: OrbitLike;
            viewer?: { controls?: OrbitLike };
          };
          const controls = r?.controls ?? r?.viewer?.controls;
          if (!controls) {
            if (++tries < 40) window.setTimeout(clamp, 250);
            return;
          }
          const az = controls.getAzimuthalAngle?.() ?? 0;
          const pol = controls.getPolarAngle?.() ?? Math.PI / 2;
          controls.minAzimuthAngle = az - YAW_CLAMP_RAD;
          controls.maxAzimuthAngle = az + YAW_CLAMP_RAD;
          controls.minPolarAngle = Math.max(0.1, pol - 0.3);
          controls.maxPolarAngle = Math.min(Math.PI - 0.1, pol + 0.22);
          controls.enablePan = false;
          const d = controls.getDistance?.();
          if (typeof d === "number") {
            // The SDK's default camera frames the whole splat cloud with
            // generous margins, which on a wide stage leaves the face a
            // stamp in an empty room. Dolly in first — pinning both
            // bounds to the target distance and updating clamps the
            // camera there — then free the range around the new home.
            // How far in depends on the stage's shape: see DEFAULT_DOLLY.
            const squareness = stageSquareness(
              container.clientWidth,
              container.clientHeight
            );
            const dolly =
              DEFAULT_DOLLY + (SQUARE_DOLLY - DEFAULT_DOLLY) * squareness;
            controls.minDistance = d * dolly;
            controls.maxDistance = d * dolly;
            controls.update?.();
            controls.minDistance = d * 0.4;
            controls.maxDistance = d * 1.5;
          }
        };
        clamp();

        // A canvas exists even while the splat scene is still loading.
        // Keep the watchdog running until the completion callback arrives.
        const canvas = container.querySelector("canvas");
        if (!canvas) {
          console.warn("[ModelStage] renderer produced no canvas");
          window.clearTimeout(watchdog);
          fail();
          return;
        }
        canvas.addEventListener("webglcontextlost", fail);
        await loaded;
        if (dead || failed) return;

        window.clearTimeout(watchdog);
        setReady(true);
        onReady?.();
      } catch (err) {
        console.warn("[ModelStage] init failed", err);
        window.clearTimeout(watchdog);
        fail();
      }
    })();

    return () => {
      dead = true;
      window.clearTimeout(watchdog);
      try {
        renderer?.dispose?.();
      } catch {
        // Disposal is courtesy; the overlay is closing either way.
      }
    };
    // `src` is stable for the life of the overlay; everything else lives
    // in refs precisely so this effect runs once.
  }, [src, onFail, onReady]);

  const fade = [
    // Fade in only once the head is actually drawing: before that the
    // stage shows the sepia room, which reads as the entrance beat
    // rather than as a broken image.
    ready ? "opacity-100" : "opacity-0",
    "transition-opacity duration-700",
  ].join(" ");

  return (
    <>
      {/* The SDK frames the splat cloud around its own centre — the neck,
          not the eyes — so on the full-viewport stage the face lands in
          the lower half, exactly where the conversation's scrim rises,
          and drowns behind the name. Lifting the whole canvas puts the
          face in the portrait position (eyes ~40% down) and lets the
          bust, not the face, be what dissolves into the dark. */}
      <div
        ref={containerRef}
        className={["absolute inset-0", fade].join(" ")}
        style={{ transform: `translate3d(0, -${lift}%, 0)` }}
        aria-hidden="true"
      />
      {/* The hem: the lift drags the canvas's bottom edge up into view,
          and the canvas is an opaque rectangle of room-tone — so a strip
          of the room's own darkness dissolves that edge before the
          scene-level scrim takes over. Tones from LivingPortrait's room
          gradient; faded in with the canvas so the photograph underneath
          is untouched until the head actually draws. */}
      <div
        aria-hidden="true"
        className={["pointer-events-none absolute inset-x-0 bottom-0", fade].join(" ")}
        style={{
          top: `${100 - lift - 10}%`,
          background:
            "linear-gradient(to bottom, rgba(16,12,9,0) 0%, rgba(16,12,9,0.95) 30%, #100c09 45%, #100c09 100%)",
        }}
      />
    </>
  );
}

interface OrbitLike {
  getAzimuthalAngle?: () => number;
  getPolarAngle?: () => number;
  getDistance?: () => number;
  update?: () => void;
  minAzimuthAngle: number;
  maxAzimuthAngle: number;
  minPolarAngle: number;
  maxPolarAngle: number;
  minDistance: number;
  maxDistance: number;
  enablePan: boolean;
}
