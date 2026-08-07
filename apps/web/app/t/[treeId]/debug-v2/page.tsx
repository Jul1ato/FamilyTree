"use client";

// V6 Step 6 TODO: this debug-only page reads pan/zoom refs during render
// to compute viewport culling and the cursor style, and calls
// performance.now() during render to measure layout time. The
// react-hooks/refs and react-hooks/purity rules disallow both.
// Refactoring (drive culling from state, move timing into a useEffect)
// is part of Step 6's debug-page wire-up; until then we silence the
// rules file-wide.
/* eslint-disable react-hooks/refs, react-hooks/purity */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams, useSearchParams } from "next/navigation";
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
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 2;

export default function PedigreeV2DebugPage() {
  const { treeId } = useParams<{ treeId: string }>();
  // V6 Step 3.5: ?debug=1 enables a per-bus overlay showing the lane,
  // first 6 chars of the parents-key hash, and bus length in px. The
  // overlay turns "this area looks wrong" into "families X and Y
  // collided on lane N" — load-bearing for Step 5 spike triage.
  const searchParams = useSearchParams();
  const debugOverlay = searchParams?.get("debug") === "1";
  // ?placement=v4|v5 — side-by-side A/B of the placement algorithms
  // during the V5 rollout; omitted → pipeline default.
  const placementParam = searchParams?.get("placement");
  const placement =
    placementParam === "v4" || placementParam === "v5"
      ? placementParam
      : undefined;
  // ?packing=on|off — mirrors the V6 viewer's kill switch for
  // leftover-component packing in "everyone" mode.
  const packingParam = searchParams?.get("packing");
  const packing =
    packingParam === "on" || packingParam === "off" ? packingParam : undefined;
  const [base, setBase] = useState<BaseState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Default to extended-family view so the focal-anchored algorithm has
  // something meaningful to render. The user picks a focus via search /
  // click; until then we show an instructional empty state.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [mode, setMode] = useState<FilterMode>("extended");
  const [query, setQuery] = useState("");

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

  // Search results — case-insensitive substring match on name. Capped
  // at 20 hits so the dropdown stays usable on a 13k tree.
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
    // V3 is focal-anchored — needs a focal to produce a meaningful
    // layout. Without one, render an empty-state prompt instead.
    if (focusedId === null) return null;
    const t0 = performance.now();
    const layout = computePedigreeLayout(base.indexes, {
      focusedId,
      mode,
      placement,
      packing,
    });
    const t1 = performance.now();
    return {
      layout,
      layoutMs: t1 - t0,
      canvasW: Math.round(layout.bbox.w + SLOT.SLOT_W * 2),
      canvasH: Math.round(layout.bbox.h + SLOT.ROW_H * 2),
    };
  }, [base, focusedId, mode, placement, packing]);

  // Fit-to-screen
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

  // Auto-fit when the layout's canvas dimensions change (filter / focus
  // change creates a different shape; refit so user always sees the
  // whole new tree without manually clicking Fit).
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

  // Wheel zoom (cursor anchor) + trackpad pan
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (e.ctrlKey || e.metaKey) {
        // Pinch-zoom on trackpad
        const factor = Math.exp(-e.deltaY * 0.01);
        const next = Math.max(
          MIN_SCALE,
          Math.min(MAX_SCALE, scaleRef.current * factor)
        );
        const ratio = next / scaleRef.current;
        txRef.current = mx - (mx - txRef.current) * ratio;
        tyRef.current = my - (my - tyRef.current) * ratio;
        scaleRef.current = next;
      } else {
        // Standard wheel = zoom, scroll-pan would need shift modifier
        const factor = Math.exp(-e.deltaY * 0.0015);
        const next = Math.max(
          MIN_SCALE,
          Math.min(MAX_SCALE, scaleRef.current * factor)
        );
        const ratio = next / scaleRef.current;
        txRef.current = mx - (mx - txRef.current) * ratio;
        tyRef.current = my - (my - tyRef.current) * ratio;
        scaleRef.current = next;
      }
      applyTransform();
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [applyTransform]);

  // Pointer drag pan
  const panRef = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-node="true"]')) return; // let card clicks through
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
      const mx = rect.width / 2;
      const my = rect.height / 2;
      const next = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, scaleRef.current * factor)
      );
      const ratio = next / scaleRef.current;
      txRef.current = mx - (mx - txRef.current) * ratio;
      tyRef.current = my - (my - tyRef.current) * ratio;
      scaleRef.current = next;
      applyTransform();
    },
    [applyTransform]
  );

  // Hovered family for the highlight overlay. `null` when nothing is
  // hovered; otherwise the parents-key string of the family whose
  // connectors should be highlighted while the rest dim.
  const [hoveredFamily, setHoveredFamily] = useState<string | null>(null);

  const edgePaths = useMemo(() => {
    if (!layoutState) return null;
    // V6 Step 6: render full topology — trunk + bus + drop + drop-bend +
    // couple as one <path> per family (so hover-highlight can scope to
    // a single listener) plus the long-bus-curve / partner-thin /
    // cross-gen layers. `buildEdgePaths` threads bridge arcs through
    // verticals at every interior crossing of an unrelated horizontal
    // so the topology is unambiguous at any zoom level.
    return buildEdgePaths(layoutState.layout.edges);
  }, [layoutState]);

  if (error) return <div className="p-4 text-red-600">Error: {error}</div>;
  if (!base || !counts) {
    return <div className="p-4 text-sm text-neutral-500">Loading…</div>;
  }
  if (focusedId === null || !layoutState || !edgePaths) {
    // Empty-state prompt: V3 is focal-anchored and needs a focal.
    return (
      <div className="flex flex-col" style={{ height: "calc(100vh - 50px)" }}>
        <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-white px-4 py-2 text-xs text-neutral-700">
          <span className="font-semibold">Pedigree V3 (debug)</span>
          <span className="text-neutral-300">|</span>
          <div className="relative">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search persons…"
              className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-xs"
              style={{ width: 240 }}
              autoFocus
            />
            {searchResults.length > 0 ? (
              <ul className="absolute left-0 top-full z-20 mt-1 max-h-64 w-72 overflow-auto rounded border border-neutral-300 bg-white shadow-lg">
                {searchResults.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedId(r.id);
                        setQuery("");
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
        </div>
        <div className="flex flex-1 items-center justify-center bg-neutral-50">
          <div className="max-w-md text-center">
            <p className="text-base font-medium text-neutral-700">
              Search for a person to begin
            </p>
            <p className="mt-2 text-sm text-neutral-500">
              The V3 layout is anchored on a focal person. Type a name above
              (e.g. <span className="font-mono">Julian</span>) and click a
              result. The tree will render with that person at the center.
            </p>
            <p className="mt-4 text-xs text-neutral-400">
              {base.indexes.personById.size.toLocaleString()} persons in this
              tree
            </p>
          </div>
        </div>
      </div>
    );
  }

  const focusedPerson = focusedId
    ? base.indexes.personById.get(focusedId)
    : null;

  // Viewport culling — only mount cards whose canvas-coord position is
  // inside the visible window (with a 1-screen margin so panning feels
  // continuous). Re-evaluated on every viewVer bump.
  void viewVer; // re-render trigger
  const vpRect = viewportRef.current?.getBoundingClientRect();
  const s = scaleRef.current;
  const tx = txRef.current;
  const ty = tyRef.current;
  let visMinX = -Infinity,
    visMaxX = Infinity,
    visMinY = -Infinity,
    visMaxY = Infinity;
  if (vpRect && s > 0) {
    const margin = 200; // px in canvas coords
    visMinX = -tx / s - margin;
    visMaxX = (vpRect.width - tx) / s + margin;
    visMinY = -ty / s - margin;
    visMaxY = (vpRect.height - ty) / s + margin;
  }
  const HARD_MOUNT_CAP = 1200; // never mount more than this regardless

  return (
    <div className="flex flex-col" style={{ height: "calc(100vh - 50px)" }}>
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-white px-4 py-2 text-xs text-neutral-700">
        <span className="font-semibold">Pedigree V2 (debug)</span>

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
            <ul
              className="absolute left-0 top-full z-20 mt-1 max-h-64 w-72 overflow-auto rounded border border-neutral-300 bg-white shadow-lg"
            >
              {searchResults.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedId(r.id);
                      setMode("extended");
                      setQuery("");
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
            <option value="everyone">
              Everyone · {counts.everyone.toLocaleString()}
            </option>
            <option value="extended" disabled={focusedId === null}>
              Extended · {counts.extended.toLocaleString()}
            </option>
            <option value="strict-lineage" disabled={focusedId === null}>
              Strict lineage · {counts.strictLineage.toLocaleString()}
            </option>
          </select>
        </label>

        <span className="text-neutral-300">|</span>
        <span>
          Focus:{" "}
          {focusedPerson ? (
            <>
              <span className="font-medium">
                {focusedPerson.name || "(unnamed)"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setFocusedId(null);
                  setMode("everyone");
                }}
                className="ml-1 text-neutral-500 underline"
              >
                clear
              </button>
            </>
          ) : (
            <span className="text-neutral-400">click a card to focus</span>
          )}
        </span>

        <span className="text-neutral-300">|</span>
        <span>
          rendered:{" "}
          <strong>{layoutState.layout.nodes.size.toLocaleString()}</strong>{" "}
          persons · {layoutState.layout.genSpan} gens ·{" "}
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
        <span>
          canvas {layoutState.canvasW.toLocaleString()}×
          {layoutState.canvasH.toLocaleString()}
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
          drag to pan · wheel / pinch to zoom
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
              // SVG itself is non-interactive; family-edge paths
              // selectively re-enable pointer-events on stroke so hover
              // works without intercepting pan-drag gestures elsewhere.
              pointerEvents: "none",
            }}
            shapeRendering="crispEdges"
          >
            {edgePaths.familyPaths.map((fp) => {
              const isHovered = hoveredFamily === fp.familyKey;
              const isOther =
                hoveredFamily !== null && hoveredFamily !== fp.familyKey;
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
                  style={{ pointerEvents: "stroke", transition: "stroke 80ms linear, stroke-width 80ms linear, stroke-opacity 80ms linear" }}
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
                strokeOpacity={hoveredFamily ? 0.18 : 1}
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
                strokeOpacity={hoveredFamily ? 0.18 : 0.6}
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
                strokeOpacity={hoveredFamily ? 0.18 : 0.5}
                strokeDasharray="2 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {/* V6 Step 3.5: ?debug=1 overlay. One small text label per
                bus with lane, parents-key hash prefix, bus length. */}
            {debugOverlay
              ? layoutState.layout.edges
                  .filter((e) => e.kind === "bus" && e.meta)
                  .map((e, i) => {
                    const meta = e.meta!;
                    const midX = (e.points[0] + e.points[2]) / 2;
                    const labelY = e.points[1] - 2; // 2 px above the bus
                    return (
                      <text
                        key={`bus-label-${i}`}
                        x={midX}
                        y={labelY}
                        fontSize={8}
                        fill="#6b7280"
                        textAnchor="middle"
                        style={{ pointerEvents: "none" }}
                      >
                        L{meta.lane} {meta.parentsKeyHash} {meta.busLength}px
                      </text>
                    );
                  })
              : null}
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
                  // No content-visibility here — see the note on
                  // FULL_CARD_BASE_STYLE in FamilyTreeViewerV6.tsx: the
                  // relevancy check lags the composited pan transform by
                  // a frame and blanks cards as they scroll in.
                }}
              >
                <PersonCard
                  person={person}
                  focused={id === focusedId}
                  inLineage={false}
                  dimmed={false}
                  onFocus={(personId) => {
                    setFocusedId(personId);
                    setMode("extended");
                  }}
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
