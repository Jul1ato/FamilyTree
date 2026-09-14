"use client";

import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import type { TreePayload, TreePerson, TreeRelation } from "@/lib/tree/types";
import { buildIndexes, type TreeIndexes } from "@/lib/tree/indexes";
import { withCreatedPerson } from "@/lib/tree/created-person";
import { CARD_DIMENSIONS, type TreeLayout } from "@/lib/tree/layout";
import type { OutMsg as LayoutWorkerOut } from "@/lib/tree/layout.worker";
import {
  loadTreePayload,
  saveTreePayload,
  schedulePayloadWrite,
} from "@/lib/tree/cache";
import { startViewTransition } from "@/lib/view-transition";
import { PersonCard } from "./PersonCard";
import { Connectors } from "./Connectors";
import { PartnerEdgeLabels } from "./PartnerEdgeLabels";
import { InfoTip } from "./InfoTip";
import { Spinner } from "@/components/ui/Spinner";
import { useT } from "@/lib/i18n/context";

const PersonDrawer = dynamic(
  () => import("./PersonDrawer").then((m) => ({ default: m.PersonDrawer })),
  {
    ssr: false,
    loading: () => (
      <aside className="flex h-full w-[360px] shrink-0 border-l border-neutral-200 bg-white" />
    ),
  }
);

// Kick the drawer chunk's fetch the moment this module loads, rather
// than waiting for the dynamic() to render its loading fallback and
// decide to import. The import resolves to the same cached module so
// there's no duplicate work — just parallelized network. Side-effected
// import (void) because we don't need the returned module here; the
// dynamic() wrapper still handles the actual React component binding.
if (typeof window !== "undefined") {
  void import("./PersonDrawer");
}

// ── pan/zoom tuning ───────────────────────────────────────────────────
// Pinch range of 0.05×–8×: 0.05 lets people zoom far enough out to see a
// 13k-person tree in one frame; 8× is enough to read a card without
// squinting. Matches tldraw; Figma goes wider (0.02×–256×) but that's
// overkill for a pedigree where nodes aren't zoomable documents.
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
// Tween duration for programmatic viewport changes (buttons, fit,
// keyboard). 220ms is short enough to feel responsive, long enough to
// communicate direction. Figma/Miro use ~200–300ms.
const TWEEN_MS = 220;
// Per-frame pan velocity decay during inertia. 0.94^60 ≈ 0.02 so a
// flick dies in ~1s, which feels natural without overshooting.
const INERTIA_DECAY = 0.94;
// Minimum |velocity| (px/frame) to keep inertia alive. Below this we
// stop rAF-ing — prevents forever-tiny-scroll.
const INERTIA_STOP = 0.25;
// Idle timeout after the last wheel event to declare the gesture over.
// Must be short enough to feel responsive on gesture end but long
// enough to survive the gap between trackpad event bursts on macOS
// (~100ms when the user eases off the fingers).
const WHEEL_IDLE_MS = 140;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

interface Props {
  treeId: string;
  focusedId: string;
  // True when the current user is owner or admin. Unlocks:
  //   * the "Show hidden persons" toolbar toggle
  //   * the "Hide this person" checkbox inside the drawer's edit form
  // When false, both controls are omitted entirely — the server RPC
  // already filters hidden persons out of the payload for these users.
  canManagePrivacy: boolean;
  canEdit?: boolean;
}

const EMPTY_INDEXES: TreeIndexes = {
  personById: new Map(),
  childrenOf: new Map(),
  parentsOf: new Map(),
  partnersOf: new Map(),
  partnerMarriage: new Map(),
};

function FamilyTreeViewerImpl({ treeId, focusedId, canManagePrivacy, canEdit = false }: Props) {
  const t = useT();

  // Payload is loaded entirely client-side: IDB first (warm loads paint
  // in <100ms), then an /api call on a miss. `null` means "still loading".
  const [localPayload, setLocalPayload] = useState<TreePayload | null>(null);
  const [loadError, setLoadError] = useState(false);

  const [serverFocusedId, setServerFocusedId] = useState(focusedId);
  const [currentFocusId, setCurrentFocusId] = useState(focusedId);
  if (focusedId !== serverFocusedId) {
    setServerFocusedId(focusedId);
    setCurrentFocusId(focusedId);
  }

  // Admin/owner-only toolbar toggle. When on, the viewer re-fetches
  // the payload with includeHidden=1 so hidden persons reappear (with
  // a "Hidden" badge). Unprivileged users never see the toggle; the
  // server RPC still gates the flag on can_manage_privacy().
  const [showHidden, setShowHidden] = useState(false);

  // Single effect that owns the data-loading state machine:
  //   1. Read IDB — if hit, paint immediately with cached data.
  //   2. Always fire a revalidation fetch with `?since=<cachedVersion>`.
  //      Empty `since` on a cache miss → API returns the full payload.
  //      Matching `since` → 204 (IDB is canonical).
  //      Otherwise → fresh payload, swap it in and re-cache.
  //
  // showHidden re-runs this effect. The IDB cache is treated as the
  // non-hidden payload only: when showHidden flips on we skip the
  // cache and fetch fresh with includeHidden=1. When it flips back we
  // rehydrate from IDB then revalidate as usual.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const cached = showHidden ? null : await loadTreePayload(treeId);
      if (cancelled) return;
      let sinceVersion = "";
      if (cached) {
        setLocalPayload(cached.payload);
        sinceVersion = cached.version;
      }

      try {
        const qs = new URLSearchParams();
        qs.set("since", sinceVersion);
        if (showHidden) qs.set("includeHidden", "1");
        const res = await fetch(
          `/api/trees/${treeId}/payload?${qs.toString()}`,
          // priority: "high" races the payload against the worker chunk
          // on the network — without it the browser scheduler can park
          // the payload behind other low-priority fetches.
          { cache: "no-store", priority: "high" } as RequestInit
        );
        if (cancelled) return;
        if (res.status === 204) return; // IDB copy is fresh
        if (!res.ok) {
          if (!cached) setLoadError(true);
          return;
        }
        const body = (await res.json()) as { payload: TreePayload; version: string };
        if (cancelled) return;
        setLocalPayload(body.payload);
        // Only cache the non-hidden view — IDB represents "what a
        // regular viewer would see." An admin toggling show-hidden
        // shouldn't poison the shared cache with hidden-bearing rows
        // the next viewer/editor isn't allowed to see.
        if (!showHidden) saveTreePayload(treeId, body.payload, body.version);
      } catch {
        // Offline / network error — if IDB had something, keep it;
        // otherwise surface a load error.
        if (!cached) setLoadError(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [treeId, showHidden]);

  // Indexes built once per payload (13k persons + 22k relations ~2MB).
  // When the payload hasn't arrived yet, use empty indexes so hooks
  // below can run unconditionally — the render path bails to a skeleton
  // while localPayload is null, so these are never read.
  const indexes = useMemo(
    () => (localPayload ? buildIndexes(localPayload) : EMPTY_INDEXES),
    [localPayload]
  );

  // Start with a tighter BFS window (2/2) so the first worker compute
  // finishes faster — 50-150ms off the cold tree-viewer load. Once the
  // first layout has painted, an effect below bumps to 3/3 so users
  // still land on the full default view shortly after.
  const [gensUp, setGensUp] = useState(2);
  const [gensDown, setGensDown] = useState(2);
  // Deferred values for the worker / layout compute: the slider UI
  // updates immediately (tracks the drag), but the heavy recompute is
  // scheduled at low priority so the drag doesn't stutter.
  const gensUpDeferred = useDeferredValue(gensUp);
  const gensDownDeferred = useDeferredValue(gensDown);
  // Tracks whether the post-first-paint expansion from 2/2 → 3/3 has
  // already run. Kept as a ref so it survives re-renders without
  // participating in them.
  const initialExpandDoneRef = useRef(false);
  const [highlightLineage, setHighlightLineage] = useState(true);
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(true);

  // Layout + lineage computation runs entirely in a Web Worker — no
  // synchronous main-thread compute on mount. The viewport renders a
  // skeleton until the worker returns the first layout. Request IDs
  // discard stale responses from rapid focus clicks.
  const [asyncLayout, setAsyncLayout] = useState<TreeLayout | null>(null);
  // Lineage stored with its focusedId so a stale reply for a previous
  // focus isn't applied after the user moved on. Off-case (highlight
  // disabled) is handled purely in render derivation — no setState in
  // effect body, per react-hooks/set-state-in-effect.
  const [lineageResult, setLineageResult] = useState<{
    focusedId: string;
    ids: Set<string>;
  } | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const lineageReqIdRef = useRef(0);

  // Boot the worker on mount. The payload is posted separately once
  // it's loaded (IDB or API) — see the `init`-posting effect below.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let w: Worker;
    try {
      w = new Worker(
        new URL("../../lib/tree/layout.worker.ts", import.meta.url),
        { type: "module" }
      );
    } catch {
      // Worker unavailable (very old browser). Fall back to the
      // main-thread compute path below.
      return;
    }
    workerRef.current = w;
    w.addEventListener("message", (ev: MessageEvent<LayoutWorkerOut>) => {
      if (ev.data.type === "layout") {
        if (ev.data.id !== reqIdRef.current) return;
        setAsyncLayout(ev.data.layout);
      } else if (ev.data.type === "lineage") {
        if (ev.data.id !== lineageReqIdRef.current) return;
        // Reconstruct Set from array — worker postMessage can't send
        // a Set directly through structured clone without extra cost.
        setLineageResult({
          focusedId: ev.data.focusedId,
          ids: new Set(ev.data.ids),
        });
      }
    });
    return () => {
      w.terminate();
      workerRef.current = null;
    };
  }, []);

  // Seed / re-seed the worker whenever the payload changes (first load,
  // mutations, revalidation results).
  useEffect(() => {
    if (!localPayload) return;
    workerRef.current?.postMessage({ type: "init", payload: localPayload });
  }, [localPayload]);

  // Kick a compute whenever the relevant inputs change. Waits for the
  // payload to be loaded so the worker has indexes to operate on.
  // Uses deferred gens values so slider drags don't fire a worker post
  // per value — React commits the deferred update when main-thread idle.
  useEffect(() => {
    if (!localPayload) return;
    if (!workerRef.current) return;
    const id = ++reqIdRef.current;
    workerRef.current.postMessage({
      type: "compute",
      id,
      focusedId: currentFocusId,
      gensUp: gensUpDeferred,
      gensDown: gensDownDeferred,
    });
  }, [currentFocusId, gensUpDeferred, gensDownDeferred, localPayload]);

  // Fallback to a main-thread compute when the worker isn't available
  // (very old browser). Lazy-imports computeLayout so the worker path
  // doesn't pay the main-bundle cost for it.
  useEffect(() => {
    if (!localPayload) return;
    if (workerRef.current) return;
    let cancelled = false;
    (async () => {
      const { computeLayout } = await import("@/lib/tree/layout");
      if (cancelled) return;
      setAsyncLayout(
        computeLayout(indexes, currentFocusId, gensUpDeferred, gensDownDeferred)
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [indexes, currentFocusId, gensUpDeferred, gensDownDeferred, localPayload]);

  const layout: TreeLayout | null = asyncLayout;

  // Once the first (tight 2/2) layout has arrived and painted, expand
  // the BFS window to the "real" default of 3/3. The setTimeout(0)
  // pushes the bump past the current microtask so first paint isn't
  // blocked, and satisfies the set-state-in-effect rule (the setState
  // happens in a macrotask callback, not synchronously in the effect).
  // Ref-guard ensures this runs exactly once per component lifetime.
  useEffect(() => {
    if (!layout || initialExpandDoneRef.current) return;
    initialExpandDoneRef.current = true;
    const id = window.setTimeout(() => {
      setGensUp(3);
      setGensDown(3);
    }, 0);
    return () => window.clearTimeout(id);
  }, [layout]);

  // Lineage BFS (5-15ms on deep ancestries) runs in the worker
  // alongside layout. When highlighting is off, no message is posted;
  // the render derivation below simply returns null. Main-thread
  // fallback covers the very-old-browser case where the worker
  // couldn't boot — a legitimate one-shot setState path.
  useEffect(() => {
    if (!highlightLineage || !localPayload) return;
    const w = workerRef.current;
    if (w) {
      const id = ++lineageReqIdRef.current;
      w.postMessage({ type: "lineage", id, focusedId: currentFocusId });
    } else {
      setLineageResult({
        focusedId: currentFocusId,
        ids: computeLineage(indexes, currentFocusId),
      });
    }
  }, [highlightLineage, currentFocusId, indexes, localPayload]);

  // Derive current lineage in render — no state write needed when the
  // user toggles highlight off, and stale worker replies for a prior
  // focus are naturally discarded by the focusedId guard.
  const lineage =
    highlightLineage && lineageResult?.focusedId === currentFocusId
      ? lineageResult.ids
      : null;

  // Optimistic patch callbacks — mutate local state so mutations are
  // instant without a server round-trip. We also write the mutated
  // payload to IndexedDB so a browser reload or navigation within the
  // session keeps the edit visible even before the server round-trip
  // completes. The cached version is cleared because we no longer know
  // the canonical fingerprint — the next revalidation will recompute it
  // and either confirm or overwrite our local copy.
  const patchPerson = useCallback(
    (updated: TreePerson) => {
      setLocalPayload((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          persons: prev.persons.map((p) => (p.id === updated.id ? updated : p)),
        };
        // Debounced — rapid edits coalesce into one 550KB IDB write.
        // pagehide listener flushes outstanding writes on navigation.
        if (!showHidden) schedulePayloadWrite(treeId, next);
        return next;
      });
    },
    [treeId, showHidden]
  );

  const patchRelations = useCallback(
    (add: TreeRelation[], remove: TreeRelation[]) => {
      setLocalPayload((prev) => {
        if (!prev) return prev;
        // Identity of a relation is (p1, p2, kind) — the trailing
        // marriage metadata is just associated data and shouldn't
        // factor into removal matching. Joining the whole tuple would
        // make a removal keyed "p1,p2,1,," fail to match a stored
        // entry keyed "p1,p2,1,2020-06-15,Rotterdam".
        const relKey = (r: TreeRelation) => `${r[0]},${r[1]},${r[2]}`;
        const removeSet = new Set(remove.map(relKey));
        const next = {
          ...prev,
          relations: [
            ...prev.relations.filter((r) => !removeSet.has(relKey(r))),
            ...add,
          ],
        };
        if (!showHidden) schedulePayloadWrite(treeId, next);
        return next;
      });
    },
    [treeId, showHidden]
  );

  // A person created in the drawer isn't in `localPayload` — it was
  // fetched before they existed, and a focus change here is a pushState
  // too, so nothing refetches. Same patch as V6; see
  // lib/tree/created-person.ts for why this matters.
  const addCreatedPerson = useCallback(
    (person: TreePerson, relations: TreeRelation[]) => {
      setLocalPayload((prev) => {
        if (!prev) return prev;
        const next = withCreatedPerson(prev, person, relations);
        if (next === prev) return prev;
        if (!showHidden) schedulePayloadWrite(treeId, next);
        return next;
      });
    },
    [treeId, showHidden]
  );

  // Applied after a successful "Hide this person and their family"
  // bulk action. The behavior splits on the current showHidden toggle:
  //   * toggle OFF → strip those persons (and their edges) from the
  //     local payload entirely, matching what the server would now
  //     return on a re-fetch.
  //   * toggle ON  → keep them, flip hidden=true so the card renders
  //     with the "hidden" badge. The admin stays in place and can
  //     undo individually.
  const onBulkHide = useCallback(
    (personIds: string[]) => {
      if (personIds.length === 0) return;
      const idSet = new Set(personIds);
      setLocalPayload((prev) => {
        if (!prev) return prev;
        const next: TreePayload = showHidden
          ? {
              ...prev,
              persons: prev.persons.map((p) =>
                idSet.has(p.id) ? { ...p, hidden: true } : p
              ),
            }
          : {
              ...prev,
              persons: prev.persons.filter((p) => !idSet.has(p.id)),
              relations: prev.relations.filter(
                ([p1, p2]) => !idSet.has(p1) && !idSet.has(p2)
              ),
            };
        if (!showHidden) schedulePayloadWrite(treeId, next);
        return next;
      });
    },
    [treeId, showHidden]
  );

  // Prefetch neighbor details on focus. Users typically click a parent,
  // partner, or child next — priming their notes/raw dates means the
  // drawer opens with content already populated. All fetches batch into
  // a single setLocalPayload so we pay one index rebuild + worker
  // recompute per focus change, not one per neighbor. Dedupe via a ref
  // Set so bouncing between focused persons doesn't re-fetch.
  const prefetchedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!localPayload) return;
    const parents = indexes.parentsOf.get(currentFocusId) ?? [];
    const partners = indexes.partnersOf.get(currentFocusId) ?? [];
    const children = indexes.childrenOf.get(currentFocusId) ?? [];
    const candidateIds = [...parents, ...partners, ...children];

    const toFetch: string[] = [];
    for (const id of candidateIds) {
      if (prefetchedRef.current.has(id)) continue;
      const p = indexes.personById.get(id);
      if (!p || p.notes !== null) continue;
      toFetch.push(id);
      prefetchedRef.current.add(id);
      if (toFetch.length >= 12) break;
    }
    if (toFetch.length === 0) return;

    const ac = new AbortController();
    (async () => {
      const results = await Promise.all(
        toFetch.map(async (id) => {
          try {
            const res = await fetch(`/api/persons/${id}`, {
              // priority: "low" keeps these behind any user-initiated
              // request (the focused person's drawer fetch, payload
              // revalidation, navigations).
              cache: "no-store",
              priority: "low",
              signal: ac.signal,
            } as RequestInit);
            if (!res.ok) {
              prefetchedRef.current.delete(id);
              return null;
            }
            const body = (await res.json()) as {
              notes: string | null;
              birthDateRaw: string | null;
              deathDateRaw: string | null;
            };
            return { id, body };
          } catch {
            // Aborts land here too; clearing lets a later focus retry.
            prefetchedRef.current.delete(id);
            return null;
          }
        })
      );
      if (ac.signal.aborted) return;

      const byId = new Map<
        string,
        { notes: string | null; birthDateRaw: string | null; deathDateRaw: string | null }
      >();
      for (const r of results) if (r) byId.set(r.id, r.body);
      if (byId.size === 0) return;

      setLocalPayload((prev) => {
        if (!prev) return prev;
        let changed = false;
        const persons = prev.persons.map((p) => {
          const body = byId.get(p.id);
          // Skip if the drawer's own fetch already populated notes —
          // avoids clobbering a just-saved optimistic edit that the
          // prefetch response couldn't have seen.
          if (!body || p.notes !== null) return p;
          changed = true;
          return {
            ...p,
            notes: body.notes ?? "",
            birthRaw: body.birthDateRaw ?? null,
            deathRaw: body.deathDateRaw ?? null,
          };
        });
        if (!changed) return prev;
        const next = { ...prev, persons };
        // Debounced like the other optimistic paths — the prefetch
        // batch may overlap with a concurrent drawer edit.
        if (!showHidden) schedulePayloadWrite(treeId, next);
        return next;
      });
    })();

    return () => ac.abort();
  }, [currentFocusId, localPayload, indexes, treeId, showHidden]);

  // ── pan & zoom ────────────────────────────────────────────────────
  // Design notes:
  //   * Zoom is exponential in wheel delta (`Math.exp(-dy * k)`), so a
  //     constant finger speed yields a constant feeling-of-zoom —
  //     this is what Figma / Miro / tldraw / d3-zoom all do.
  //   * We never hard-clamp deltaY. Past experiments that did (clamp to
  //     ±80) felt "gummy" because fast pinches stopped tracking the
  //     fingers. Instead we auto-detect mouse-wheel vs trackpad by
  //     delta magnitude and pick a different exponent per device.
  //   * Scale limits are soft: going past MIN/MAX scales the applied
  //     factor so it asymptotically resists, then springs back when the
  //     gesture ends. Feels like iOS rubber-banding.
  //   * Pan has inertia — both pointer-drag and trackpad two-finger
  //     pan keep gliding after release, decayed per frame.
  //   * Every programmatic viewport change (buttons / keyboard / fit)
  //     tweens via rAF with ease-out-cubic so nothing snaps.
  const viewportRef = useRef<HTMLDivElement>(null);
  // Inner canvas gets transform written directly via ref during gestures
  // (no React reconciliation at 60-240Hz). React still renders this div
  // when layout/payload changes; a useLayoutEffect below re-applies the
  // current transform from refs on every render so those re-renders
  // don't reset the viewport.
  const innerCanvasRef = useRef<HTMLDivElement>(null);
  // Scale state drives the zoom indicator (Math.round(scale * 100) %).
  // setViewport only calls setScale when the integer percentage changes,
  // so scroll/pan zoom gestures trigger maybe ~15 React renders across
  // the whole gesture instead of 60-240/sec.
  const [scale, setScale] = useState(0.8);
  // Refs are the source of truth for the viewport transform. rAF loops,
  // animations, inertia, springs, and the imperative setViewport all
  // read/write these — state is a derived projection for the indicator.
  const scaleRef = useRef(0.8);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  // Last integer percentage pushed to React state; avoids redundant
  // setScale calls when the rounded value hasn't changed.
  const displayedPctRef = useRef(Math.round(0.8 * 100));
  // Cached viewport rect so pointermove/wheel don't force a layout
  // reflow via getBoundingClientRect on every event. Refreshed on mount,
  // on resize (ResizeObserver), and on pointerdown/wheelstart as a
  // defensive catch for rare off-screen layout shifts.
  const rectRef = useRef<DOMRect | null>(null);

  const panRef = useRef<{ x: number; y: number; tx: number; ty: number; t: number } | null>(null);
  const cursorRef = useRef<{ x: number; y: number } | null>(null);

  // Velocity sampling ring for inertia. We store recent (dx, dy, t)
  // samples and average the last ~100ms on release.
  const velSamplesRef = useRef<Array<{ dx: number; dy: number; t: number }>>([]);
  // Active rAF loop for either tween or inertia. Only one runs at a
  // time; cancelling is the sync point for "user interrupted".
  const rafRef = useRef<number | null>(null);
  // Timer that fires ~140ms after the last wheel event — when it
  // fires we assume the trackpad gesture ended and can spring back /
  // start pan inertia.
  const wheelIdleRef = useRef<number | null>(null);
  // Velocity accumulator for trackpad pan (no pointerup to trigger
  // inertia, so we track it during wheel events).
  const wheelPanVelRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  // Mark the first fit-to-screen so we skip the tween on mount.
  const firstFitRef = useRef(true);
  // Last canvas dims we auto-fit to. Used to skip the auto-fit when the
  // layout reference changes but the tree shape didn't — e.g. a stale
  // worker recompute resolves while the user is mid-`centerOnFocused`.
  const lastFitDimsRef = useRef<{ w: number; h: number } | null>(null);

  const setViewport = useCallback((s: number, x: number, y: number) => {
    scaleRef.current = s;
    txRef.current = x;
    tyRef.current = y;
    // Direct DOM write — bypasses React reconciliation at gesture rate.
    // translate3d also pins the canvas to its own GPU compositor layer
    // so pan/zoom is pure texture translation, no repaint.
    const el = innerCanvasRef.current;
    if (el) {
      el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`;
    }
    // Only re-render when the zoom indicator's integer percentage
    // actually changes. Cuts scroll-pan renders to zero and zoom renders
    // to ~15 total across a typical gesture.
    const pct = Math.round(s * 100);
    if (pct !== displayedPctRef.current) {
      displayedPctRef.current = pct;
      setScale(s);
    }
  }, []);

  // Refresh the cached viewport rect. Called on mount, on resize
  // (ResizeObserver below), and as a defensive catch at gesture start.
  const refreshRect = useCallback(() => {
    const el = viewportRef.current;
    if (el) rectRef.current = el.getBoundingClientRect();
  }, []);

  useEffect(() => {
    refreshRect();
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(refreshRect);
    ro.observe(el);
    return () => ro.disconnect();
  }, [refreshRect]);

  // Re-apply the imperative transform from refs after every React
  // render. Whenever React re-renders the canvas for layout/payload
  // reasons, it omits transform from the inline style — this effect
  // re-establishes the current viewport so React commits don't visually
  // reset it. Runs before the browser paints, so no flash. Runs on
  // every commit (no deps) intentionally; the cost is a single style
  // write.
  useLayoutEffect(() => {
    const el = innerCanvasRef.current;
    if (el) {
      el.style.transform = `translate3d(${txRef.current}px, ${tyRef.current}px, 0) scale(${scaleRef.current})`;
    }
  });

  const cancelAnimations = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (wheelIdleRef.current != null) {
      clearTimeout(wheelIdleRef.current);
      wheelIdleRef.current = null;
    }
    velSamplesRef.current.length = 0;
    wheelPanVelRef.current.vx = 0;
    wheelPanVelRef.current.vy = 0;
  }, []);

  // Apply a zoom factor around a specific point. Rubber-bands past
  // MIN_SCALE/MAX_SCALE — lets the user feel the wall instead of
  // hitting it dead.
  const zoomAt = useCallback(
    (factor: number, pointX: number, pointY: number) => {
      const prev = scaleRef.current;
      let next = prev * factor;
      if (next > MAX_SCALE) {
        const over = next / MAX_SCALE - 1;
        next = MAX_SCALE * (1 + Math.tanh(over * 4) * 0.2);
      } else if (next < MIN_SCALE) {
        const under = MIN_SCALE / next - 1;
        next = MIN_SCALE / (1 + Math.tanh(under * 4) * 0.2);
      }
      if (next === prev) return;
      const r = next / prev;
      const newTx = pointX - (pointX - txRef.current) * r;
      const newTy = pointY - (pointY - tyRef.current) * r;
      setViewport(next, newTx, newTy);
    },
    [setViewport]
  );

  // Tween viewport to a target state. Cancels any in-flight animation
  // or inertia so it's safe to call from any user input path.
  const animateTo = useCallback(
    (targetScale: number, targetTx: number, targetTy: number, duration = TWEEN_MS) => {
      cancelAnimations();
      const start = { s: scaleRef.current, x: txRef.current, y: tyRef.current };
      const t0 = performance.now();
      const step = () => {
        const t = Math.min(1, (performance.now() - t0) / duration);
        const e = easeOutCubic(t);
        setViewport(
          start.s + (targetScale - start.s) * e,
          start.x + (targetTx - start.x) * e,
          start.y + (targetTy - start.y) * e
        );
        if (t < 1) rafRef.current = requestAnimationFrame(step);
        else rafRef.current = null;
      };
      rafRef.current = requestAnimationFrame(step);
    },
    [setViewport, cancelAnimations]
  );

  // If the scale was pushed outside [MIN, MAX] via rubber-band, spring
  // it back — preserving the cursor anchor so the tree doesn't jump.
  const springScaleIntoBounds = useCallback(() => {
    const s = scaleRef.current;
    if (s >= MIN_SCALE && s <= MAX_SCALE) return false;
    const target = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
    const rect = rectRef.current;
    const c = cursorRef.current;
    let px = 0;
    let py = 0;
    if (rect) {
      px = c && c.x >= 0 && c.x <= rect.width ? c.x : rect.width / 2;
      py = c && c.y >= 0 && c.y <= rect.height ? c.y : rect.height / 2;
    }
    const r = target / s;
    animateTo(target, px - (px - txRef.current) * r, py - (py - tyRef.current) * r, 180);
    return true;
  }, [animateTo]);

  // Drive inertia glide from a starting velocity. Velocity is in
  // px/frame (assuming ~16.67ms frames). Decays exponentially, stops
  // when slower than INERTIA_STOP, cancels on any user input.
  const startInertia = useCallback(
    (vx: number, vy: number) => {
      if (Math.hypot(vx, vy) < INERTIA_STOP) return;
      const step = () => {
        vx *= INERTIA_DECAY;
        vy *= INERTIA_DECAY;
        if (Math.hypot(vx, vy) < INERTIA_STOP) {
          rafRef.current = null;
          return;
        }
        setViewport(scaleRef.current, txRef.current + vx, tyRef.current + vy);
        rafRef.current = requestAnimationFrame(step);
      };
      rafRef.current = requestAnimationFrame(step);
    },
    [setViewport]
  );

  const zoomButton = useCallback(
    (factor: number) => {
      const rect = rectRef.current;
      if (!rect) return;
      const c = cursorRef.current;
      const px = c && c.x >= 0 && c.x <= rect.width ? c.x : rect.width / 2;
      const py = c && c.y >= 0 && c.y <= rect.height ? c.y : rect.height / 2;
      const prev = scaleRef.current;
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev * factor));
      if (next === prev) return;
      const r = next / prev;
      animateTo(next, px - (px - txRef.current) * r, py - (py - tyRef.current) * r);
    },
    [animateTo]
  );

  const onFocus = useCallback(
    (id: string) => {
      setCurrentFocusId(id);
      setDrawerOpen(true);
      window.history.pushState(null, "", `/t/${treeId}/tree/${id}`);
    },
    [treeId, showHidden]
  );

  // Sync currentFocusId when the user navigates with the browser back/forward buttons.
  useEffect(() => {
    const onPopState = () => {
      const parts = window.location.pathname.split("/");
      const id = parts[parts.length - 1];
      if (id && id.length === 36) setCurrentFocusId(id);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const fitToScreen = useCallback(
    (animated = true) => {
      const el = viewportRef.current;
      if (!el || !layout || layout.canvasWidth === 0 || layout.canvasHeight === 0) return;
      const pad = 60;
      const sx = (el.clientWidth - pad * 2) / layout.canvasWidth;
      const sy = (el.clientHeight - pad * 2) / layout.canvasHeight;
      const s = Math.min(Math.max(Math.min(sx, sy), MIN_SCALE), 1.5);
      const nx = (el.clientWidth - layout.canvasWidth * s) / 2;
      const ny = (el.clientHeight - layout.canvasHeight * s) / 2;
      if (animated) animateTo(s, nx, ny);
      else {
        cancelAnimations();
        setViewport(s, nx, ny);
      }
    },
    [layout, animateTo, cancelAnimations, setViewport]
  );

  const centerOnFocused = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !layout) return;
    const node = layout.nodes.find((n) => n.id === currentFocusId);
    if (!node) return;
    const targetScale = 1.0;
    const cardCenterX = node.x + CARD_DIMENSIONS.CARD_W / 2;
    const cardCenterY = node.y + CARD_DIMENSIONS.CARD_H / 2;
    animateTo(
      targetScale,
      el.clientWidth / 2 - cardCenterX * targetScale,
      el.clientHeight / 2 - cardCenterY * targetScale
    );
  }, [layout, currentFocusId, animateTo]);

  const resetTo100 = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    // Anchor at viewport center, not at origin.
    const prev = scaleRef.current;
    const r = 1 / prev;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    animateTo(1, cx - (cx - txRef.current) * r, cy - (cy - tyRef.current) * r);
  }, [animateTo]);

  // Auto-fit on first mount and whenever layout size changes.
  // First mount: instant (no tween — would animate from 0.8 to fit,
  // looks like the page is loading). Subsequent: tweened. We gate on
  // layout being non-null so the first "real" fit is the one that
  // consumes the no-tween slot, not a no-op before the worker returned.
  // Skip the fit when the canvas dims haven't changed since the last
  // fit, otherwise a stale worker recompute that lands mid-`centerOnFocused`
  // would yank the user's centered view back to fit-all.
  useEffect(() => {
    if (!layout) return;
    const w = layout.canvasWidth;
    const h = layout.canvasHeight;
    if (firstFitRef.current) {
      firstFitRef.current = false;
      lastFitDimsRef.current = { w, h };
      fitToScreen(false);
      return;
    }
    const last = lastFitDimsRef.current;
    if (last && last.w === w && last.h === h) return;
    lastFitDimsRef.current = { w, h };
    fitToScreen(true);
  }, [fitToScreen, layout]);

  // Attach wheel / gesture listeners as NATIVE non-passive handlers.
  // React synthesizes wheel events as passive by default, which makes
  // `e.preventDefault()` a no-op — the browser then zooms the whole
  // page instead of just the canvas. Native listeners with
  // `{ passive: false }` fix both the in-canvas zoom and the Safari
  // pinch-zoom that would otherwise zoom the window.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const scheduleWheelIdle = () => {
      if (wheelIdleRef.current != null) clearTimeout(wheelIdleRef.current);
      wheelIdleRef.current = window.setTimeout(() => {
        wheelIdleRef.current = null;
        // Trackpad pan: glide on release.
        const v = wheelPanVelRef.current;
        const sprang = springScaleIntoBounds();
        if (!sprang && Math.hypot(v.vx, v.vy) >= INERTIA_STOP) {
          startInertia(v.vx, v.vy);
        }
        wheelPanVelRef.current.vx = 0;
        wheelPanVelRef.current.vy = 0;
      }, WHEEL_IDLE_MS);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Any wheel event kills in-flight tweens/inertia so the user
      // never fights the animation.
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      // Use the cached rect (refreshed on mount, on resize, and on
      // pointerdown). Saves a forced layout reflow on every wheel tick.
      const rect = rectRef.current ?? el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      cursorRef.current = { x: cx, y: cy };

      // Normalize delta across deltaMode (pixel / line / page).
      const modeScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dy = e.deltaY * modeScale;
      const dx = e.deltaX * modeScale;

      // Input classification:
      //   * ctrlKey/metaKey → trackpad pinch OR Ctrl+wheel → zoom to cursor
      //   * non-zero deltaX or small dy (trackpad scroll) → pan
      //   * large |dy|, integer-ish → mouse wheel → zoom to cursor
      const isPinch = e.ctrlKey || e.metaKey;
      const looksLikeMouseWheel =
        !isPinch && Math.abs(dx) < 1 && Math.abs(dy) >= 40 && dy === Math.trunc(dy);
      const isTwoFingerPan = !isPinch && !looksLikeMouseWheel && (Math.abs(dx) > 0 || Math.abs(dy) > 0);

      if (isPinch) {
        // Trackpad pinch: ~3–15 px per event. Mouse-ctrl-wheel: ~100px.
        // A single exponent works for both because exp() is smooth,
        // but we cap per-event zoom to 1.5× so a single mouse click
        // is still gentle.
        const k = 0.01;
        const raw = Math.exp(-dy * k);
        const f = Math.max(1 / 1.5, Math.min(1.5, raw));
        zoomAt(f, cx, cy);
        scheduleWheelIdle();
      } else if (isTwoFingerPan) {
        setViewport(scaleRef.current, txRef.current - dx, tyRef.current - dy);
        // Record velocity for release inertia. px/frame @ 16.67ms.
        const v = wheelPanVelRef.current;
        // Exponential smoothing so one stray tiny event doesn't kill
        // the flick — alpha biased toward the new sample.
        v.vx = v.vx * 0.5 + -dx * 0.5;
        v.vy = v.vy * 0.5 + -dy * 0.5;
        scheduleWheelIdle();
      } else {
        // Mouse wheel no modifier → zoom at cursor. Smaller exponent
        // for the big 100px ticks.
        const k = 0.003;
        const raw = Math.exp(-dy * k);
        const f = Math.max(1 / 1.5, Math.min(1.5, raw));
        zoomAt(f, cx, cy);
        scheduleWheelIdle();
      }
    };

    const prevent = (e: Event) => e.preventDefault();

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", prevent as EventListener);
    el.addEventListener("gesturechange", prevent as EventListener);
    el.addEventListener("gestureend", prevent as EventListener);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", prevent as EventListener);
      el.removeEventListener("gesturechange", prevent as EventListener);
      el.removeEventListener("gestureend", prevent as EventListener);
    };
  }, [zoomAt, setViewport, startInertia, springScaleIntoBounds, localPayload]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest("[data-node='true']")) return;
      e.preventDefault();
      // User grabbed the canvas → cancel any glide/tween mid-flight.
      cancelAnimations();
      // Defensive rect refresh at gesture start — catches layout shifts
      // the ResizeObserver didn't cover (e.g. adjacent panel resized).
      refreshRect();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      panRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: txRef.current,
        ty: tyRef.current,
        t: performance.now(),
      };
      velSamplesRef.current.length = 0;
    },
    [cancelAnimations, refreshRect]
  );
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    // Cached rect avoids getBoundingClientRect → layout reflow on every
    // pointer event. Rect was refreshed at pointerdown so it's fresh.
    const rect = rectRef.current;
    if (rect) {
      cursorRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    const p = panRef.current;
    if (!p) return;
    const nx = p.tx + (e.clientX - p.x);
    const ny = p.ty + (e.clientY - p.y);
    // Sample ring stores cumulative offset from pan start with a
    // timestamp. On release we pick the window from (now - 100ms) to
    // now and compute velocity from the endpoints — robust to jitter
    // and to the user pausing mid-drag before flicking.
    const samples = velSamplesRef.current;
    samples.push({ dx: nx - p.tx, dy: ny - p.ty, t: performance.now() });
    if (samples.length > 8) samples.shift();
    setViewport(scaleRef.current, nx, ny);
  }, [setViewport]);
  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const wasPanning = panRef.current != null;
      panRef.current = null;
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      if (!wasPanning) return;
      // Compute release velocity from the last ~100ms of cumulative
      // offsets. Since samples store cumulative-from-start, the last
      // 100ms window is tail-vs-tail-older.
      const samples = velSamplesRef.current;
      if (samples.length < 2) return;
      const now = performance.now();
      let startIdx = 0;
      for (let i = samples.length - 1; i >= 0; i--) {
        if (now - samples[i].t > 100) {
          startIdx = i;
          break;
        }
      }
      const a = samples[startIdx];
      const b = samples[samples.length - 1];
      const dt = Math.max(1, b.t - a.t);
      const vx = ((b.dx - a.dx) / dt) * 16.67;
      const vy = ((b.dy - a.dy) / dt) * 16.67;
      velSamplesRef.current.length = 0;
      startInertia(vx, vy);
    },
    [startInertia]
  );

  const onDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("[data-node='true']")) return;
      const rect = rectRef.current;
      if (!rect) return;
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const prev = scaleRef.current;
      const factor = 1.75;
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev * factor));
      if (next === prev) return;
      const r = next / prev;
      animateTo(next, cx - (cx - txRef.current) * r, cy - (cy - tyRef.current) * r, 260);
    },
    [animateTo]
  );

  // Keyboard shortcuts: +/-/0/1 for zoom, arrows to pan. Ignored when
  // typing in an input/textarea (the sidebar search uses one).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable) return;
      switch (e.key) {
        case "+":
        case "=":
          zoomButton(1.2);
          e.preventDefault();
          break;
        case "-":
        case "_":
          zoomButton(1 / 1.2);
          e.preventDefault();
          break;
        case "0":
          fitToScreen(true);
          e.preventDefault();
          break;
        case "1":
          resetTo100();
          e.preventDefault();
          break;
        case "ArrowUp":
        case "ArrowDown":
        case "ArrowLeft":
        case "ArrowRight": {
          const step = e.shiftKey ? 200 : 50;
          let dx = 0;
          let dy = 0;
          if (e.key === "ArrowUp") dy = step;
          else if (e.key === "ArrowDown") dy = -step;
          else if (e.key === "ArrowLeft") dx = step;
          else dx = -step;
          animateTo(scaleRef.current, txRef.current + dx, tyRef.current + dy, 160);
          e.preventDefault();
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomButton, fitToScreen, resetTo100, animateTo]);

  // Cleanup any live rAF / timers on unmount.
  useEffect(() => () => cancelAnimations(), [cancelAnimations]);

  // ── search ────────────────────────────────────────────────────────
  // Defer the query so the text input commits immediately while the
  // results list (iterating 13k persons) renders at low priority.
  // On fast devices there's no visible lag; on slow devices the input
  // stays responsive and results catch up when typing pauses.
  const deferredQuery = useDeferredValue(query);
  const matches = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (q.length < 2 || !localPayload) return [];
    const out: TreePerson[] = [];
    for (const p of localPayload.persons) {
      if (p.isPlaceholder) continue;
      // nameLower/surnameLower are precomputed in normalizeTreePayload,
      // so the hot path is pure String.prototype.includes (no per-person
      // toLowerCase allocation). Fallback for stale IDB entries cached
      // before these fields existed.
      const nameLower = p.nameLower ?? p.name.toLowerCase();
      const surnameLower = p.surnameLower ?? p.surname.toLowerCase();
      if (nameLower.includes(q) || surnameLower.includes(q)) {
        out.push(p);
        if (out.length >= 20) break;
      }
    }
    return out;
  }, [deferredQuery, localPayload]);

  const focusedPerson = indexes.personById.get(currentFocusId);

  // Decorate layout nodes with per-card render data once per (layout,
  // focus, lineage) change — the render map then pulls from this array
  // without per-card indexes.get() / Set.has() calls on every re-render
  // (drawer toggle, scale-indicator tick, drawerRelations update…).
  const decoratedNodes = useMemo(() => {
    if (!layout) return [];
    const out: Array<{
      id: string;
      x: number;
      y: number;
      person: TreePerson;
      focused: boolean;
      inLineage: boolean;
      dimmed: boolean;
    }> = [];
    for (const n of layout.nodes) {
      const person = indexes.personById.get(n.id);
      if (!person) continue;
      const inLineage = !!(lineage && lineage.has(n.id));
      const dimmed = !!(lineage && !lineage.has(n.id)) && n.id !== focusedId;
      out.push({
        id: n.id,
        x: n.x,
        y: n.y,
        person,
        focused: n.id === currentFocusId,
        inLineage,
        dimmed,
      });
    }
    return out;
  }, [layout, indexes, lineage, currentFocusId, focusedId]);

  // Build the relations summary the drawer renders. We hydrate from the
  // indexes (which include every person, even placeholders — this list
  // should show them so the user can fix unlinked placeholders).
  const drawerRelations = useMemo(() => {
    const map = (ids: string[] | undefined) =>
      (ids ?? [])
        .map((id) => indexes.personById.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
    return {
      parents: map(indexes.parentsOf.get(currentFocusId)),
      partners: map(indexes.partnersOf.get(currentFocusId)),
      children: map(indexes.childrenOf.get(currentFocusId)),
    };
  }, [indexes, currentFocusId]);

  // Payload hasn't arrived (or fetch failed with no IDB fallback) →
  // render a lightweight skeleton so the page paints immediately.
  if (!localPayload) {
    return (
      <div className="flex h-full w-full">
        <aside className="flex w-72 shrink-0 flex-col gap-4 border-r border-neutral-200 bg-neutral-900 p-4" />
        <div className="relative flex-1 overflow-hidden bg-neutral-50">
          {loadError ? (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-neutral-500">
              {t("noNodesFound")}
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-neutral-50">
              <div className="ft-fade-in flex flex-col items-center gap-3">
                <Spinner size="lg" />
                <p className="text-sm text-neutral-500">{t("loadingTree")}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Payload loaded but the focused personId isn't in it — invalid URL
  // (the equivalent of the former server-side notFound()). Show a
  // recoverable inline message instead of a 404.
  if (!focusedPerson) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-neutral-50">
        <div className="flex flex-col items-center gap-2 text-sm text-neutral-600">
          <span>{t("noFocused")}</span>
          <a
            href={`/t/${treeId}/tree`}
            className="text-amber-700 hover:underline"
          >
            {t("navBackToTrees")}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full">
      {/* Sidebar */}
      <aside className="flex w-72 shrink-0 flex-col gap-4 border-r border-neutral-200 bg-neutral-900 p-4 text-neutral-200">
        <div>
          <h2 className="text-sm font-semibold text-white">{t("focused")}</h2>
          <p className="mt-1 text-sm">{focusedPerson?.name ?? t("noFocused")}</p>
          {focusedPerson?.birth || focusedPerson?.death ? (
            <p className="text-xs text-neutral-400">
              {focusedPerson?.birth ? `${t("bornAbbr")} ${focusedPerson.birth}` : null}
              {focusedPerson?.birth && focusedPerson?.death ? " · " : null}
              {focusedPerson?.death ? `${t("diedAbbr")} ${focusedPerson.death}` : null}
            </p>
          ) : null}
          <p className="mt-2 rounded bg-neutral-800 px-2 py-1 text-xs font-medium text-amber-300">
            {t("nodeCount", {
              count: (layout?.nodes.length ?? 0).toLocaleString(),
              total: (localPayload?.persons.length ?? 0).toLocaleString(),
            })}
          </p>
        </div>

        <div>
          <label className="text-xs font-medium uppercase tracking-wide text-neutral-400">
            {t("search")}
          </label>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="mt-1 w-full rounded bg-neutral-800 px-2 py-1 text-sm text-white outline-none placeholder:text-neutral-500 focus:bg-neutral-700"
          />
          {matches.length > 0 ? (
            <ul className="mt-1 max-h-64 overflow-y-auto rounded bg-neutral-800 text-sm">
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      onFocus(p.id);
                    }}
                    className="block w-full truncate px-2 py-1 text-left hover:bg-neutral-700"
                  >
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <div className="flex items-center gap-1">
            <label className="text-xs font-medium uppercase tracking-wide text-neutral-400">
              {t("ancestorsLabel", { count: gensUp })}
            </label>
            <InfoTip text={t("ancestorsTooltip")} />
          </div>
          <input
            type="range"
            min={1}
            max={6}
            value={gensUp}
            onChange={(e) => setGensUp(Number(e.target.value))}
            className="mt-1 w-full"
          />
        </div>
        <div>
          <div className="flex items-center gap-1">
            <label className="text-xs font-medium uppercase tracking-wide text-neutral-400">
              {t("descendantsLabel", { count: gensDown })}
            </label>
            <InfoTip text={t("descendantsTooltip")} />
          </div>
          <input
            type="range"
            min={1}
            max={6}
            value={gensDown}
            onChange={(e) => setGensDown(Number(e.target.value))}
            className="mt-1 w-full"
          />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={highlightLineage}
            onChange={(e) => setHighlightLineage(e.target.checked)}
          />
          {t("highlightLineage")}
        </label>

        {canManagePrivacy ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)}
            />
            {t("showHiddenPersons")}
          </label>
        ) : null}

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={centerOnFocused}
            className="rounded bg-amber-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
          >
            {t("centerOn", { name: focusedPerson?.firstName || focusedPerson?.name?.split(" ")[0] || t("focused").toLowerCase() })}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => fitToScreen(true)}
              className="flex-1 rounded bg-neutral-800 px-2 py-1 text-xs hover:bg-neutral-700"
              title={t("fitAll") + " (0)"}
            >
              {t("fitAll")}
            </button>
            <button
              type="button"
              onClick={() => zoomButton(1.2)}
              className="w-10 rounded bg-neutral-800 text-xs hover:bg-neutral-700"
              title={t("zoomIn")}
            >
              +
            </button>
            <button
              type="button"
              onClick={() => zoomButton(1 / 1.2)}
              className="w-10 rounded bg-neutral-800 text-xs hover:bg-neutral-700"
              title={t("zoomOut")}
            >
              −
            </button>
          </div>
        </div>

      </aside>

      {/* Canvas */}
      <div
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
        className="relative flex-1 touch-none select-none overflow-hidden bg-neutral-50"
        // eslint-disable-next-line react-hooks/refs
        style={{ cursor: panRef.current ? "grabbing" : "grab" }}
      >
        {layout ? (
          <div
            ref={innerCanvasRef}
            style={{
              position: "absolute",
              transformOrigin: "0 0",
              // will-change pins the canvas to its own GPU compositor
              // layer so pan/zoom is pure texture translation, no paint.
              // The transform itself is applied imperatively (see the
              // useLayoutEffect + setViewport path) to bypass React
              // reconciliation during gestures.
              willChange: "transform",
              width: layout.canvasWidth,
              height: layout.canvasHeight,
            }}
          >
            <Connectors
              connectors={layout.connectors}
              width={layout.canvasWidth}
              height={layout.canvasHeight}
            />
            <PartnerEdgeLabels
              nodes={layout.nodes}
              relations={localPayload?.relations ?? []}
              width={layout.canvasWidth}
              height={layout.canvasHeight}
            />
            {decoratedNodes.map((d) => (
              // The wrapper owns positioning, hover effects, and the
              // content-visibility: auto hint — with a real layout box
              // at (d.x, d.y) with fixed CARD_W/CARD_H, the browser
              // skips painting cards far offscreen during zoom-in.
              // The contain-intrinsic-size placeholder keeps layout
              // stable when content is skipped (no scroll jumps).
              <div
                key={d.id}
                data-node="true"
                style={{
                  position: "absolute",
                  left: d.x,
                  top: d.y,
                  width: CARD_DIMENSIONS.CARD_W,
                  height: CARD_DIMENSIONS.CARD_H,
                  contentVisibility: "auto",
                  containIntrinsicSize: `${CARD_DIMENSIONS.CARD_W}px ${CARD_DIMENSIONS.CARD_H}px`,
                }}
                className="hover:z-10 hover:scale-[1.02] hover:shadow-md transition-transform"
              >
                <PersonCard
                  person={d.person}
                  focused={d.focused}
                  inLineage={d.inLineage}
                  dimmed={d.dimmed}
                  onFocus={onFocus}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-neutral-50">
            <div className="ft-fade-in flex flex-col items-center gap-3">
              <Spinner size="lg" />
              <p className="text-sm text-neutral-500">{t("computingLayout")}</p>
            </div>
          </div>
        )}
        {layout && layout.nodes.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-neutral-500">
            {t("noNodesFound")}
          </div>
        ) : null}

        {!drawerOpen && focusedPerson ? (
          <button
            type="button"
            onClick={() => startViewTransition(() => setDrawerOpen(true))}
            className="absolute right-3 top-3 rounded border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            {t("showDetails")}
          </button>
        ) : null}

        {/* Zoom indicator — click to fit, also a low-key keyboard hint. */}
        <button
          type="button"
          onClick={() => fitToScreen(true)}
          title={t("zoomHint")}
          className="absolute bottom-3 left-3 rounded border border-neutral-300 bg-white/90 px-2 py-1 text-[11px] font-medium text-neutral-700 shadow-sm backdrop-blur hover:bg-white"
        >
          {Math.round(scale * 100)}%
        </button>
      </div>

      {drawerOpen ? (
        <PersonDrawer
          treeId={treeId}
          person={focusedPerson ?? null}
          relations={drawerRelations}
          allPersons={localPayload.persons}
          indexes={indexes}
          canManagePrivacy={canManagePrivacy}
          canEdit={canEdit}
          onFocus={onFocus}
          onClose={() => startViewTransition(() => setDrawerOpen(false))}
          onPatchPerson={patchPerson}
          onPatchRelations={patchRelations}
          onPersonCreated={addCreatedPerson}
          onBulkHide={onBulkHide}
        />
      ) : null}
    </div>
  );
}

function computeLineage(
  indexes: ReturnType<typeof buildIndexes>,
  rootId: string
): Set<string> {
  const out = new Set<string>();
  const up: string[] = [rootId];
  while (up.length) {
    const id = up.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const pid of indexes.parentsOf.get(id) ?? []) up.push(pid);
  }
  const down: string[] = [rootId];
  while (down.length) {
    const id = down.pop()!;
    if (out.has(id) && id !== rootId) continue;
    out.add(id);
    for (const cid of indexes.childrenOf.get(id) ?? []) down.push(cid);
  }
  return out;
}

export const FamilyTreeViewer = memo(FamilyTreeViewerImpl);
