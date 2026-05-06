"use client";

// V6 live tree viewer. Cloned from
//   apps/web/app/t/[treeId]/debug-v2/page.tsx
// with these adaptations:
//   - takes treeId / focusedId / canManagePrivacy as props (parallels
//     the framework FamilyTreeViewer's prop shape so the page route
//     hands them off the same way)
//   - skips the empty-state search prompt — focal comes from URL
//   - default mode = "production" (matches the framework wrapper's
//     visible scope; what the spike has been showing)
//   - adds gens-up + gens-down sliders to the toolbar
//   - strips the ?debug=1 per-bus label overlay (debug-only triage)
//
// TODO: dedupe with debug-v2 once the V6 viewer is locked in. Both
// share ~90% of the pan/zoom/render code; an extracted V6CanvasView
// component would let debug-v2 stay a thin debug wrapper while this
// is the user-facing entry.
//
// The page reads pan/zoom refs during render to drive viewport culling
// and cursor style. The react-hooks/refs and react-hooks/purity rules
// disallow that pattern; refactoring it (drive culling from state, move
// timing into useEffect) is out of scope for the v0 ship.
/* eslint-disable react-hooks/refs, react-hooks/purity */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { buildIndexes, type TreeIndexes } from "@/lib/tree/indexes";
import {
  computePedigreeLayoutV3 as computePedigreeLayout,
  computeRelatedSet,
  SLOT,
  type FilterMode,
  type PedigreeV3Layout as PedigreeLayout,
} from "@/lib/tree/pedigree-v3";
import { buildEdgePaths } from "@/lib/tree/pedigree-v3/edge-paths";
import { PersonCard } from "@/components/tree/PersonCard";
import type { TreePayload } from "@/lib/tree/types";

interface BaseState {
  payload: TreePayload;
  indexes: TreeIndexes;
  fetchMs: number;
  indexMs: number;
}

interface LayoutState {
  layout: PedigreeLayout;
  layoutMs: number;
  canvasW: number;
  canvasH: number;
  gens: number;
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 2;

// Slider bounds. gensUp goes deep because Julian's tree has 19 known
// generations; gensDown is shallower since user-trees rarely have more
// than a handful of descendants below focal. Defaults match the spike's
// "production" experience.
const GENS_UP_MIN = 1;
const GENS_UP_MAX = 19;
const GENS_DOWN_MIN = 1;
const GENS_DOWN_MAX = 6;
const DEFAULT_GENS_UP = 6;
const DEFAULT_GENS_DOWN = 6;

interface FamilyTreeViewerV6Props {
  treeId: string;
  focusedId: string;
  // Reserved for future drawer / edit integration. Wired through so the
  // page route can pass it without any changes when we add the drawer.
  canManagePrivacy?: boolean;
}

export function FamilyTreeViewerV6({
  treeId,
  focusedId,
  canManagePrivacy: _canManagePrivacy,
}: FamilyTreeViewerV6Props) {
  void _canManagePrivacy; // reserved
  const router = useRouter();
  const [base, setBase] = useState<BaseState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<FilterMode>("production");
  const [gensUp, setGensUp] = useState<number>(DEFAULT_GENS_UP);
  const [gensDown, setGensDown] = useState<number>(DEFAULT_GENS_DOWN);
  const [query, setQuery] = useState("");
  // Hovered family for the highlight overlay. `null` when nothing is
  // hovered; otherwise the parents-key string of the family whose
  // connectors should be highlighted while the rest dim to 18%.
  // Declared up here (rather than next to its only usage) so
  // `navigateToFocus` below can clear it before route-change.
  const [hoveredFamily, setHoveredFamily] = useState<string | null>(null);

  // Belt-and-suspenders for the same hover-stuck bug: when `focusedId`
  // changes from outside the component (browser back/forward, direct
  // URL, etc.), reset hover. Uses the React docs' "track previous
  // prop in a ref, conditionally setState during render" pattern —
  // setState during render is permitted as long as it's gated on a
  // detected prop change, and it dodges the project's
  // react-hooks/set-state-in-effect lint rule that the useEffect
  // version would trip.
  const lastFocusedRef = useRef(focusedId);
  if (lastFocusedRef.current !== focusedId) {
    lastFocusedRef.current = focusedId;
    setHoveredFamily(null);
  }

  // Focus is URL-driven: clicking a card or picking a search result
  // navigates to /t/<treeId>/tree-v6/<personId>; React re-renders with
  // the new `focusedId` prop. Keeps the URL shareable, back-button
  // working, and avoids local-state-vs-prop drift.
  const navigateToFocus = useCallback(
    (personId: string) => {
      // Clear any in-flight hover BEFORE the route change. If the user
      // was hovering a path while clicking a card, the path unmounts
      // before pointerLeave can fire, leaving `hoveredFamily` set to a
      // key that no longer exists in the new layout — every path then
      // dims to 18% opacity and the tree looks half-erased (the
      // 1.12.png bug).
      setHoveredFamily(null);
      router.push(`/t/${treeId}/tree-v6/${personId}`);
    },
    [router, treeId]
  );

  // Imperative pan/zoom state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const [scaleDisplay, setScaleDisplay] = useState(100);

  // Viewport version counter — bumped (rAF-throttled) on every
  // pan/zoom. Cards re-derive their visible set when this changes.
  const [viewVer, setViewVer] = useState(0);
  const viewVerRafRef = useRef<number | null>(null);
  const scheduleViewBump = useCallback(() => {
    if (viewVerRafRef.current !== null) return;
    viewVerRafRef.current = requestAnimationFrame(() => {
      viewVerRafRef.current = null;
      setViewVer((v) => v + 1);
    });
  }, []);

  const applyTransform = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return;
    el.style.transform = `translate3d(${txRef.current}px, ${tyRef.current}px, 0) scale(${scaleRef.current})`;
    const pct = Math.round(scaleRef.current * 100);
    setScaleDisplay((prev) => (prev !== pct ? pct : prev));
    scheduleViewBump();
  }, [scheduleViewBump]);

  // Re-apply transform after every render (React resets inline style)
  useLayoutEffect(() => {
    applyTransform();
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t0 = performance.now();
        const res = await fetch(`/api/trees/${treeId}/payload?since=`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`payload fetch ${res.status}`);
        const body = (await res.json()) as { payload: TreePayload };
        if (cancelled) return;
        const t1 = performance.now();
        const indexes = buildIndexes(body.payload);
        const t2 = performance.now();
        setBase({
          payload: body.payload,
          indexes,
          fetchMs: t1 - t0,
          indexMs: t2 - t1,
        });
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [treeId]);

  const searchResults = useMemo(() => {
    if (!base) return [];
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: Array<{ id: string; name: string; sub: string }> = [];
    for (const p of base.payload.persons) {
      const lower = p.nameLower ?? p.name.toLowerCase();
      if (!lower.includes(q)) continue;
      const years: string[] = [];
      if (p.birth) years.push(p.birth.slice(0, 4));
      if (p.death) years.push(p.death.slice(0, 4));
      out.push({
        id: p.id,
        name: p.name || "(unnamed)",
        sub: years.join("–"),
      });
      if (out.length >= 20) break;
    }
    return out;
  }, [base, query]);

  const counts = useMemo(() => {
    if (!base) return null;
    const everyone = base.indexes.personById.size;
    if (focusedId === null || !base.indexes.personById.has(focusedId)) {
      return { everyone, extended: everyone, strictLineage: everyone };
    }
    const extended = computeRelatedSet(base.indexes, focusedId, "extended").size;
    const strictLineage = computeRelatedSet(
      base.indexes,
      focusedId,
      "strict-lineage"
    ).size;
    return { everyone, extended, strictLineage };
  }, [base, focusedId]);

  const layoutState = useMemo<LayoutState | null>(() => {
    if (!base) return null;
    if (focusedId === null) return null;
    const t0 = performance.now();
    const layout = computePedigreeLayout(base.indexes, {
      focusedId,
      mode,
      gensUp,
      gensDown,
    });
    const t1 = performance.now();
    const gens =
      layout.nodes.size === 0
        ? 0
        : 1 +
          Array.from(layout.nodes.values()).reduce(
            (m, n) => Math.max(m, n.gen),
            0
          );
    return {
      layout,
      layoutMs: t1 - t0,
      canvasW: Math.round(layout.bbox.w + SLOT.SLOT_W * 2),
      canvasH: Math.round(layout.bbox.h + SLOT.ROW_H * 2),
      gens,
    };
  }, [base, focusedId, mode, gensUp, gensDown]);

  const fitToScreen = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !layoutState) return;
    const rect = vp.getBoundingClientRect();
    const padding = 40;
    const availW = rect.width - padding * 2;
    const availH = rect.height - padding * 2;
    const sx = availW / layoutState.canvasW;
    const sy = availH / layoutState.canvasH;
    const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(sx, sy)));
    scaleRef.current = s;
    txRef.current = (rect.width - layoutState.canvasW * s) / 2;
    tyRef.current = (rect.height - layoutState.canvasH * s) / 2;
    applyTransform();
  }, [layoutState, applyTransform]);

  const lastFittedDimsRef = useRef<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!layoutState) return;
    const last = lastFittedDimsRef.current;
    if (
      last &&
      last.w === layoutState.canvasW &&
      last.h === layoutState.canvasH
    ) {
      return;
    }
    lastFittedDimsRef.current = {
      w: layoutState.canvasW,
      h: layoutState.canvasH,
    };
    fitToScreen();
  }, [layoutState, fitToScreen]);

  // Zoom helper used by wheel + button handlers. Per-event factor is
  // capped at 1.5× / (1/1.5)× so a single mouse-wheel tick or a fast
  // pinch doesn't slam the scale into the wall — same shape as the
  // framework viewer's `zoomAt`. Anchor (px, py) is in viewport coords.
  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      const prev = scaleRef.current;
      const cappedFactor = Math.max(1 / 1.5, Math.min(1.5, factor));
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev * cappedFactor));
      if (next === prev) return;
      const r = next / prev;
      txRef.current = px - (px - txRef.current) * r;
      tyRef.current = py - (py - tyRef.current) * r;
      scaleRef.current = next;
      applyTransform();
    },
    [applyTransform]
  );

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // Wheel handler — same input classification as the framework
    // viewer ([apps/web/components/tree/FamilyTreeViewer.tsx]):
    //   * ctrl/meta wheel → trackpad pinch (or Ctrl+wheel) → zoom
    //   * large integer dy with no dx → mouse wheel → zoom
    //   * anything else → 2-finger trackpad pan
    // Different `k` per branch keeps zoom feeling consistent across
    // input devices despite their different per-event delta magnitudes.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;

      // Normalize delta across deltaMode (pixel / line / page).
      const modeScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dy = e.deltaY * modeScale;
      const dx = e.deltaX * modeScale;

      const isPinch = e.ctrlKey || e.metaKey;
      const looksLikeMouseWheel =
        !isPinch &&
        Math.abs(dx) < 1 &&
        Math.abs(dy) >= 40 &&
        dy === Math.trunc(dy);
      const isTwoFingerPan =
        !isPinch &&
        !looksLikeMouseWheel &&
        (Math.abs(dx) > 0 || Math.abs(dy) > 0);

      if (isPinch) {
        // Trackpad pinch: tiny per-event delta. k=0.01 gives smooth
        // exponential zoom; the 1.5× cap inside zoomAt keeps stray
        // big events gentle.
        zoomAt(Math.exp(-dy * 0.01), cx, cy);
      } else if (isTwoFingerPan) {
        // Pan instead of zoom — what trackpad two-finger drag should
        // do. Translates 1:1 with the gesture.
        txRef.current -= dx;
        tyRef.current -= dy;
        applyTransform();
      } else {
        // Mouse wheel no modifier → zoom at cursor. Smaller k for the
        // ~100px-per-tick mouse-wheel events.
        zoomAt(Math.exp(-dy * 0.003), cx, cy);
      }
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [zoomAt, applyTransform]);

  const panRef = useRef<{
    startX: number;
    startY: number;
    startTx: number;
    startTy: number;
  } | null>(null);
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-node="true"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    panRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTx: txRef.current,
      startTy: tyRef.current,
    };
  }, []);
  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const p = panRef.current;
      if (!p) return;
      txRef.current = p.startTx + (e.clientX - p.startX);
      tyRef.current = p.startTy + (e.clientY - p.startY);
      applyTransform();
    },
    [applyTransform]
  );
  const onPointerUp = useCallback((e: React.PointerEvent) => {
    panRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      zoomAt(factor, rect.width / 2, rect.height / 2);
    },
    [zoomAt]
  );

  const edgePaths = useMemo(() => {
    if (!layoutState) return null;
    return buildEdgePaths(layoutState.layout.edges);
  }, [layoutState]);

  // Sanity-check the hovered key against the current layout. If hover
  // state was set against an OLD layout and we re-rendered with a
  // different one (focal changed, gens slider moved, mode switched)
  // before pointerLeave could fire, `hoveredFamily` may still hold a
  // key that doesn't exist in the current `familyPaths`. Without this
  // check, `isOther` is true for EVERY path and the whole tree dims
  // to 18% opacity — at low zoom that's effectively invisible (1.14.png).
  // Resolving the key against the current layout makes that failure
  // mode impossible: a stale key reads as "not hovered" and the tree
  // renders normal. Defense-in-depth on top of `navigateToFocus`'s
  // explicit clear and the focal-prop ref reset.
  const effectiveHoveredFamily = useMemo<string | null>(() => {
    if (!edgePaths || hoveredFamily === null) return null;
    for (const fp of edgePaths.familyPaths) {
      if (fp.familyKey === hoveredFamily) return hoveredFamily;
    }
    return null;
  }, [hoveredFamily, edgePaths]);

  if (error) return <div className="p-4 text-red-600">Error: {error}</div>;
  if (!base || !counts) {
    return <div className="p-4 text-sm text-neutral-500">Loading…</div>;
  }
  if (!layoutState || !edgePaths) {
    return <div className="p-4 text-sm text-neutral-500">Computing layout…</div>;
  }

  const focusedPerson = base.indexes.personById.get(focusedId);

  void viewVer;
  const vpRect = viewportRef.current?.getBoundingClientRect();
  const s = scaleRef.current;
  const tx = txRef.current;
  const ty = tyRef.current;
  let visMinX = -Infinity,
    visMaxX = Infinity,
    visMinY = -Infinity,
    visMaxY = Infinity;
  if (vpRect && s > 0) {
    const margin = 200;
    visMinX = -tx / s - margin;
    visMaxX = (vpRect.width - tx) / s + margin;
    visMinY = -ty / s - margin;
    visMaxY = (vpRect.height - ty) / s + margin;
  }
  const HARD_MOUNT_CAP = 1200;

  return (
    <div className="flex flex-col" style={{ height: "calc(100vh - 50px)" }}>
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-white px-4 py-2 text-xs text-neutral-700">
        <span className="font-semibold">V6 layout</span>

        <span className="text-neutral-300">|</span>
        <div className="relative">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search persons…"
            className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs"
            style={{ width: 180 }}
          />
          {searchResults.length > 0 ? (
            <ul className="absolute left-0 top-full z-20 mt-1 max-h-64 w-72 overflow-auto rounded border border-neutral-300 bg-white shadow-lg">
              {searchResults.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      navigateToFocus(r.id);
                    }}
                    className="flex w-full items-baseline justify-between gap-2 px-2 py-1 text-left text-xs hover:bg-neutral-100"
                  >
                    <span className="truncate">{r.name}</span>
                    {r.sub ? (
                      <span className="shrink-0 text-neutral-500">{r.sub}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <span className="text-neutral-300">|</span>
        <label className="flex items-center gap-1">
          <span className="text-neutral-500">Filter:</span>
          <select
            className="rounded border border-neutral-300 bg-white px-1 py-0.5"
            value={mode}
            onChange={(e) => setMode(e.target.value as FilterMode)}
          >
            <option value="production">
              Production · ahnentafel + immediate family
            </option>
            <option value="extended">
              Extended · {counts.extended.toLocaleString()}
            </option>
            <option value="strict-lineage">
              Strict lineage · {counts.strictLineage.toLocaleString()}
            </option>
            <option value="everyone">
              Everyone · {counts.everyone.toLocaleString()}
            </option>
          </select>
        </label>

        <span className="text-neutral-300">|</span>
        <label className="flex items-center gap-1">
          <span className="text-neutral-500">Up:</span>
          <input
            type="range"
            min={GENS_UP_MIN}
            max={GENS_UP_MAX}
            value={gensUp}
            onChange={(e) => setGensUp(Number(e.target.value))}
            className="w-24"
          />
          <span className="w-5 tabular-nums">{gensUp}</span>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-neutral-500">Down:</span>
          <input
            type="range"
            min={GENS_DOWN_MIN}
            max={GENS_DOWN_MAX}
            value={gensDown}
            onChange={(e) => setGensDown(Number(e.target.value))}
            className="w-24"
          />
          <span className="w-5 tabular-nums">{gensDown}</span>
        </label>

        <span className="text-neutral-300">|</span>
        <span>
          Focus:{" "}
          {focusedPerson ? (
            <span className="font-medium">
              {focusedPerson.name || "(unnamed)"}
            </span>
          ) : (
            <span className="text-neutral-400">unknown</span>
          )}
        </span>

        <span className="text-neutral-300">|</span>
        <span>
          rendered:{" "}
          <strong>{layoutState.layout.nodes.size.toLocaleString()}</strong>{" "}
          persons · {layoutState.gens} gens ·{" "}
          {layoutState.layout.edges.length.toLocaleString()} edges ·{" "}
          <span
            className={
              layoutState.layout.lint.brokenEdges.length > 0 ||
              layoutState.layout.lint.overlappingCards.length > 0
                ? "font-semibold text-red-600"
                : "font-semibold text-emerald-600"
            }
          >
            lint:{" "}
            {layoutState.layout.lint.brokenEdges.length === 0 &&
            layoutState.layout.lint.overlappingCards.length === 0
              ? "✓ clean"
              : `${layoutState.layout.lint.brokenEdges.length} broken edges, ${layoutState.layout.lint.overlappingCards.length} overlaps`}
          </span>
        </span>
        <span className="text-neutral-300">|</span>
        <span>
          fetch {base.fetchMs.toFixed(0)}ms · index {base.indexMs.toFixed(0)}ms
          · layout <strong>{layoutState.layoutMs.toFixed(0)}ms</strong>
        </span>
        <span className="text-neutral-300">|</span>
        <span>scale {scaleDisplay}%</span>
        <span className="text-neutral-300">|</span>
        <button
          type="button"
          onClick={fitToScreen}
          className="rounded border border-neutral-300 bg-white px-2 py-0.5 hover:bg-neutral-50"
        >
          Fit
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.25)}
          className="rounded border border-neutral-300 bg-white px-2 py-0.5 hover:bg-neutral-50"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          className="rounded border border-neutral-300 bg-white px-2 py-0.5 hover:bg-neutral-50"
        >
          −
        </button>
        <span className="text-neutral-400">
          drag to pan · wheel / pinch to zoom · hover any line to highlight that family
        </span>
      </div>

      <div
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative flex-1 touch-none select-none overflow-hidden bg-neutral-50"
        style={{ cursor: panRef.current ? "grabbing" : "grab" }}
      >
        <div
          ref={canvasRef}
          style={{
            position: "absolute",
            transformOrigin: "0 0",
            willChange: "transform",
            width: layoutState.canvasW,
            height: layoutState.canvasH,
          }}
        >
          <svg
            width={layoutState.canvasW}
            height={layoutState.canvasH}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              pointerEvents: "none",
            }}
            shapeRendering="crispEdges"
          >
            {edgePaths.familyPaths.map((fp) => {
              const isHovered = effectiveHoveredFamily === fp.familyKey;
              const isOther =
                effectiveHoveredFamily !== null &&
                effectiveHoveredFamily !== fp.familyKey;
              return (
                <path
                  key={fp.familyKey}
                  d={fp.d}
                  fill="none"
                  stroke={isHovered ? "#2563eb" : "#94a3b8"}
                  strokeWidth={isHovered ? 2.5 : 1.5}
                  strokeOpacity={isOther ? 0.18 : 1}
                  strokeLinecap="butt"
                  vectorEffect="non-scaling-stroke"
                  style={{
                    pointerEvents: "stroke",
                    transition:
                      "stroke 80ms linear, stroke-width 80ms linear, stroke-opacity 80ms linear",
                  }}
                  onPointerEnter={() => setHoveredFamily(fp.familyKey)}
                  onPointerLeave={() => setHoveredFamily(null)}
                />
              );
            })}
            {edgePaths.longBusCurves && (
              <path
                d={edgePaths.longBusCurves}
                fill="none"
                stroke="#94a3b8"
                strokeWidth={1.5}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 1}
                strokeLinecap="butt"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {edgePaths.partnerThin && (
              <path
                d={edgePaths.partnerThin}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={1}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 0.6}
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {edgePaths.crossGen && (
              <path
                d={edgePaths.crossGen}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={1}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 0.5}
                strokeDasharray="2 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {(() => {
            const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
            const cards: React.ReactNode[] = [];
            for (const [id, n] of layoutState.layout.nodes) {
              const cardLeft = n.x + slotPad;
              const cardRight = cardLeft + SLOT.CARD_W;
              const cardBottom = n.y + SLOT.CARD_H;
              if (
                cardRight < visMinX ||
                cardLeft > visMaxX ||
                cardBottom < visMinY ||
                n.y > visMaxY
              ) {
                continue;
              }
              const person = base.indexes.personById.get(id);
              if (!person) continue;
              cards.push(
                <div
                  key={id}
                  data-node="true"
                  style={{
                    position: "absolute",
                    left: cardLeft,
                    top: n.y,
                    width: SLOT.CARD_W,
                    height: SLOT.CARD_H,
                    contentVisibility: "auto",
                    containIntrinsicSize: `${SLOT.CARD_W}px ${SLOT.CARD_H}px`,
                  }}
                >
                  <PersonCard
                    person={person}
                    focused={id === focusedId}
                    inLineage={false}
                    dimmed={false}
                    onFocus={navigateToFocus}
                  />
                </div>
              );
              if (cards.length >= HARD_MOUNT_CAP) break;
            }
            return cards;
          })()}
        </div>
      </div>
    </div>
  );
}
