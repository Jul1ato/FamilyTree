"use client";
import { sessionViewSlot, useQueryScope } from "@/lib/query/provider";
import { HintReviewDialog } from "@/components/records/HintReviewDialog";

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
/* eslint-disable react-hooks/refs */

import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { buildIndexes, type TreeIndexes } from "@/lib/tree/indexes";
import { applyPinch } from "@/lib/tree/pinch";
import {
  matchesMobileLayout,
  useIsCoarsePointer,
  useIsMobile,
} from "@/components/ui/useMediaQuery";
import { PersonPeekBar } from "./PersonPeekBar";
import { Dialog } from "@/components/ui/Dialog";
import { appendToTrail, focusFromTreePath, trailFromHistoryState } from "@/lib/tree/visit-trail";
import {
  cullRect,
  runwayPx,
  shouldEmergencyCull,
  GESTURE_CULL_MS,
  type CulledViewStamp,
} from "@/lib/tree/viewport-cull";
import {
  computePedigreeLayoutV3 as computePedigreeLayout,
  computeRelatedSet,
  SLOT,
  type FilterMode,
  type PedigreeV3Layout as PedigreeLayout,
} from "@/lib/tree/pedigree-v3";
import {
  buildEdgePaths,
  edgeToPath,
  type EndedLabel,
  type FamilyPath as BuiltFamilyPath,
  type PathBBox,
  type PathSegment,
} from "@/lib/tree/pedigree-v3/edge-paths";
import {
  buildGridIndex,
  queryGrid,
  type GridIndex,
} from "@/lib/tree/pedigree-v3/spatial-index";
import type { OutMsg as LayoutWorkerOut } from "@/lib/tree/layout.worker";
import {
  loadTreePayload,
  deleteTreePayload,
  saveTreePayload,
  schedulePayloadWrite,
} from "@/lib/tree/cache";
import { PersonCard } from "@/components/tree/PersonCard";
import { ShareDialog } from "@/components/tree/ShareDialog";
import {
  TOOLBAR_ACTION_ICON,
  TOOLBAR_GHOST_ACTION,
  TOOLBAR_AI_ACTION,
  TOOLBAR_AI_ACTIVE,
} from "@/components/tree/toolbar-action-styles";
import {
  TreeCanvas,
  FAR_EDGE_POINT_BUDGET,
  FAR_SCALE,
  LOW_DETAIL_SCALE,
  LOW_DETAIL_EXIT_SCALE,
  type TreeCanvasHandle,
  type TreeCanvasDots,
  type TreeCanvasEdges,
} from "@/components/tree/TreeCanvas";
import { searchPersons } from "@/lib/search";
import { withCreatedPerson } from "@/lib/tree/created-person";
import type { TreePayload, TreePerson, TreeRelation } from "@/lib/tree/types";
import { useT } from "@/lib/i18n/context";
import type { TranslationKey } from "@/lib/i18n/translations";
import {
  clampMode,
  TREE_AI_DEFAULTS,
  type ApplyMode,
  type ProviderId,
  type TreeAiSettings,
} from "@/lib/records/ai-settings";
import { reunionEligible } from "@/lib/ai/reunion";
import type { ReunionProviderAvailability } from "./AiModeMenu";

// Hoisted, not an inline literal at the default: a fresh object per
// render would be a new prop identity every time and defeat the memo on
// everything downstream of it.
const NO_REUNION_PROVIDERS: ReunionProviderAvailability = {
  elevenlabs: false,
  did: false,
  replicate: false,
};

// Drawer is dynamically imported so its ~70KB chunk doesn't block the
// initial canvas paint. The side-effected import below kicks the chunk
// fetch the moment this module loads (parallel to the layout worker
// chunk) so by the time the user clicks a card the drawer is usually
// already cached. Mirrors FamilyTreeViewer.tsx.
// Loading skeletons mirror the real panels' responsive shells (sheet
// below md, 360px sidebar at md+) so the swap-in doesn't jump.
const PersonDrawer = dynamic(
  () => import("./PersonDrawer").then((m) => ({ default: m.PersonDrawer })),
  {
    ssr: false,
    loading: () => (
      <aside className="fixed inset-x-0 bottom-0 z-40 flex h-[85dvh] w-full rounded-t-2xl border-t border-neutral-200 bg-white shadow-2xl md:static md:inset-x-auto md:bottom-auto md:z-auto md:h-full md:w-[360px] md:shrink-0 md:rounded-none md:border-l md:border-t-0 md:shadow-none" />
    ),
  }
);

if (typeof window !== "undefined") {
  void import("./PersonDrawer");
}

// Same treatment for the AI panel, minus the eager prefetch: most
// sessions never open it, and its chunk pulls in the server-action
// client stubs the drawer already pays for.
const AiChatPanel = dynamic(
  () => import("./AiChatPanel").then((m) => ({ default: m.AiChatPanel })),
  {
    ssr: false,
    loading: () => (
      <aside className="fixed inset-0 z-40 flex h-dvh w-full bg-white md:static md:inset-auto md:z-auto md:h-full md:w-[360px] md:shrink-0 md:border-l md:border-neutral-200" />
    ),
  }
);

// The records workspace as a dialog, not a route — same lazy treatment,
// same reasoning: most sessions never open it.
const RecordsOverlay = dynamic(
  () =>
    import("@/components/records/RecordsOverlay").then((m) => ({
      default: m.RecordsOverlay,
    })),
  {
    ssr: false,
    // The overlay's own backdrop, painted while its chunk downloads, so
    // the click is acknowledged on the first frame instead of after the
    // network. Deliberately inert — no Escape handler, no close — for
    // the moment it is on screen before the real overlay replaces it.
    loading: () => (
      <div
        className="fixed inset-0 z-50 bg-neutral-900/40"
        role="presentation"
        aria-hidden
      />
    ),
  }
);

// Weerzien. Same lazy treatment and the strongest case for it in the
// app: the overlay pulls in the whole scene — portrait animation, the
// transcript, the speech engine — and most sessions never open it.
// ssr:false because it reads window on mount (portal target, focus
// restore, matchMedia) and there is nothing to pre-render anyway.
const ReunionOverlay = dynamic(
  () =>
    import("@/components/reunion/ReunionOverlay").then((m) => ({
      default: m.ReunionOverlay,
    })),
  { ssr: false }
);

interface BaseState {
  payload: TreePayload;
  indexes: TreeIndexes;
  fetchMs: number;
  indexMs: number;
}

interface LayoutState {
  identity: string;
  layout: PedigreeLayout;
  // Grid spatial index built in the worker alongside the layout.
  // Used by cardsView to cull in O(visible cells) instead of O(nodes).
  // Optional because the main-thread fallback may compute it later.
  grid: GridIndex | null;
  layoutMs: number;
  canvasW: number;
  canvasH: number;
}

// Pan/zoom tuning — ported from FamilyTreeViewer.tsx so the V6 viewer
// feels the same as the framework tree (rubber-band, inertia, tweens).
// Pinch range 0.05×–8×: 0.05 lets the user zoom out far enough to see a
// 13k-person tree; 8× is enough to read a card without squinting. Matches
// tldraw.
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
// …except when the layout genuinely needs more room than that. 0.05 is
// the right floor for a tree that fits at 0.05; for "iedereen" on 13k
// people the honest fit scale is a few percent, and a hard floor above
// it is what forced fitToScreen into its height-only fallback. The floor
// therefore becomes dynamic (see `minScaleRef`), bounded below by
// ABS_MIN_SCALE so no layout can drop the user into a scale where a
// whole generation is a sub-pixel smear.
const ABS_MIN_SCALE = 0.002;
// "Fit to screen" never zooms *in*. A two-person tree scaled up to the
// 8× pinch ceiling just to fill the window reads as a bug, not as fitted.
const FIT_MAX_SCALE = 1;
const FIT_PADDING = 40;

// What "the whole tree on screen" costs, in one place. Shared by
// fitToScreen (which zooms to it) and the dynamic zoom floor (which has
// to stay below it, or the user can never reach the fitted view by
// pinching). Measures the CARDS, not the canvas box: canvasW/H pad the
// layout by a whole SLOT_W / ROW_H per axis and cards start at slotPad,
// so fitting the padded box threw away ~a slot of viewport on every side
// and left the tree sitting visibly off-centre.
function measureFit(
  rect: { width: number; height: number },
  layoutState: LayoutState
) {
  const availW = Math.max(1, rect.width - FIT_PADDING * 2);
  const availH = Math.max(1, rect.height - FIT_PADDING * 2);
  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  const contentW = layoutState.layout.bbox.w + SLOT.CARD_W;
  const contentH = layoutState.layout.bbox.h + SLOT.CARD_H;
  return {
    availW,
    availH,
    slotPad,
    contentW,
    contentH,
    ideal: Math.min(availW / contentW, availH / contentH),
  };
}
// Tween duration for programmatic viewport changes (buttons, fit).
// 220 ms is short enough to feel responsive, long enough to communicate
// direction.
const TWEEN_MS = 220;
// Per-frame pan velocity decay during inertia. 0.94^60 ≈ 0.02 so a
// flick dies in ~1 s.
const INERTIA_DECAY = 0.94;
// Minimum |velocity| (px/frame) to keep inertia alive.
const INERTIA_STOP = 0.25;
// Idle timeout after the last wheel event to declare the gesture over.
const WHEEL_IDLE_MS = 140;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

// Rows in the search dropdown. Twelve rather than the twenty this used
// to show: the results are ranked now, so row thirteen is genuinely a
// worse answer than row one, and a list long enough to need scrolling
// invites reading it instead of refining the query.
const SEARCH_RESULT_LIMIT = 12;

// Filter dropdown choices, in display order. Labels and descriptions are
// translation keys, not literals — this toolbar is customer-facing and the
// default locale is Dutch. Each option carries a one-paragraph description
// rendered by the per-row info button so users can tell the four modes
// apart without leaving the toolbar; the wording describes what the family
// looks like, not how the filter is implemented.
const FILTER_OPTIONS: ReadonlyArray<{
  value: FilterMode;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
}> = [
  {
    value: "production",
    labelKey: "toolbarViewClose",
    descriptionKey: "toolbarViewCloseDesc",
  },
  {
    value: "extended",
    labelKey: "toolbarViewExtended",
    descriptionKey: "toolbarViewExtendedDesc",
  },
  {
    value: "strict-lineage",
    labelKey: "toolbarViewDirect",
    descriptionKey: "toolbarViewDirectDesc",
  },
  {
    value: "branch",
    labelKey: "toolbarViewBranch",
    descriptionKey: "toolbarViewBranchDesc",
  },
  {
    value: "everyone",
    labelKey: "toolbarViewEveryone",
    descriptionKey: "toolbarViewEveryoneDesc",
  },
];

const FILTER_MODES: ReadonlySet<string> = new Set(
  FILTER_OPTIONS.map((o) => o.value)
);

const isFilterMode = (v: string | null | undefined): v is FilterMode =>
  typeof v === "string" && FILTER_MODES.has(v);

// Card mount cap. Full PersonCard is heavier (avatar img, font work,
// gradient backgrounds) than a canvas-drawn minicard, but only the DOM
// band (LOW_DETAIL_EXIT_SCALE and up) ever mounts one, and at that zoom
// a 1600 px viewport holds a few hundred cards at most.
//
// The cap is NOT a bound on tree size — the grid spatial index and the
// viewport margin already bound the candidate set to what is on screen.
// It only decides what happens in the worst case (a window resized huge
// at exactly the handover scale, now also widened by the velocity
// lookahead — see viewport-cull.ts — during a fast pan: ~1674 candidates
// at 4K/s=0.4 with the lookahead maxed out, vs ~1306 at rest), so the
// centre-priority sort in cardsView stays a periphery-only concern. That
// sort's centre is itself biased toward the pan direction while the cap
// is biting, so overflow sheds the TRAILING band rather than the
// pre-mounted leading strip the lookahead exists to protect.
//
// Historical note: this used to be 20000, chosen so the whole 13k tree
// could stay mounted and mask a cull-cutoff-shifts-on-pan flicker. That
// flicker is fixed at the source (centre-priority mounting) — and the
// DOM band no longer HAS a 13k-tree worst case, since TreeCanvas now
// owns every scale below LOW_DETAIL_EXIT_SCALE.
//
// The emergency cull (see viewport-cull.ts's runwayPx/shouldEmergencyCull)
// makes the periphery this cap sheds during a fast pan reappear sooner,
// but can't make the cap's own shed set never happen — a violent flick at
// the 4K/handover worst case above can still shed ~100 periphery cards
// for a beat. TreeCanvas's skeleton underlay (shown during any real
// DOM-band gesture — see showGestureUnderlay) is what actually covers
// that: cap-shed cards show as pale skeletons, never as void, until the
// next commit re-mounts them for real.
const HARD_MOUNT_CAP = 1200;
// The phone cap. A 390×844 viewport at DOM-band scales shows ~30–60
// cards, so 500 still covers the cull margin and inertia runway several
// times over — at half the worst-case DOM weight and GC pressure of the
// laptop number above.
const HARD_MOUNT_CAP_MOBILE = 500;

// Below this, a card paints under ~17 px wide and clicking one is a
// coin flip, so a click means "take me closer" instead of "select".
// FAR_SCALE (imported from TreeCanvas — the same value decides where
// its own dots-vs-minicard draw ramp switches) is the second knob on
// that same click handler: at and above it, cards are legible enough
// that a generous hit-test slack would feel like clicking through to
// the wrong person instead of a helpful near-miss margin.
const FAR_CLICK_ZOOM_SCALE = 0.08;
const FAR_CLICK_ZOOM_FACTOR = 3;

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

// A slider value read back out of the URL. Anything that isn't a whole
// number inside the slider's own range falls back to the default — a
// hand-edited `?gensUp=999` should look like an unset one, not stretch
// the layout to a depth the control can't undo.
function clampGens(
  raw: string | null | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

// Quantized view identity for scheduleViewBump's cull-tick skip. A drag
// slower than one 100-screen-px cell per tick (or a zoom that doesn't
// move the rounded percentage) produces an identical cull key, so the
// tick can skip the render + card-set re-derivation entirely — cell size
// is in screen px and comfortably inside the 200 px BASE viewport margin
// (see viewport-cull.ts) every cull uses, so a skipped tick can never
// expose an unculled strip. The velocity lookahead only ever ADDS to that
// base margin (rect(v) is a strict superset of rect(0)), so this
// invariant holds regardless of pan speed. tx/ty are screen-space (see
// writeTransform), so no scale division is needed here.
function cullKeyOf(tx: number, ty: number, scale: number, width: number): string {
  return `${Math.round(tx / 100)}:${Math.round(ty / 100)}:${Math.round(
    scale * 100
  )}:${width}`;
}

// Pure hysteresis step for the canvas↔DOM band boundary, extracted so
// the hysteresis itself (not just its current inputs) is unit-testable
// without mounting the whole component. Once in the canvas band, stay
// there until scale climbs past the exit threshold; once in the DOM
// band, stay there until scale drops back below the enter threshold.
// Without this, a pinch or fling that leaves the scale hovering near
// the boundary would flip the entire render strategy — and therefore
// every mounted card — on alternate cull ticks.
export function nextBand(prevCanvas: boolean, s: number): boolean {
  return prevCanvas ? s < LOW_DETAIL_EXIT_SCALE : s < LOW_DETAIL_SCALE;
}

// Nearest-card hit test shared by canvas-band clicks and hover-cursor
// feedback. `slackX`/`slackY` extend the search past each card's own
// rect — generous (a full card) at true far zoom where precision
// clicking is unrealistic, tight (a quarter card) once cards are
// legible minicards, so a click/hover on genuinely empty canvas stays a
// miss instead of magnetizing to a card a card-width away. Plain
// function (not a hook) so it can be called equally from a React event
// handler closing over `layoutState` state and from the imperative
// hover-rAF loop reading `layoutStateRef.current`.
function findNearestCard(
  layoutState: LayoutState,
  cx: number,
  cy: number,
  slackX: number,
  slackY: number
): string | null {
  const grid = layoutState.grid;
  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  const ids: Iterable<string> = grid
    ? queryGrid(grid, cx - slackX, cy - slackY, cx + slackX, cy + slackY)
    : layoutState.layout.nodes.keys();
  let bestId: string | null = null;
  // Squared cutoff at the slack radius, so a click/hover on genuinely
  // empty canvas stays empty. Without it the grid-less fallback path
  // would scan the whole layout and always find *something* nearest.
  let bestDist = Math.max(slackX, slackY) * Math.max(slackX, slackY);
  for (const id of ids) {
    const n = layoutState.layout.nodes.get(id);
    if (!n) continue;
    const ccx = n.x + slotPad + SLOT.CARD_W / 2;
    const ccy = n.y + SLOT.CARD_H / 2;
    const dx = ccx - cx;
    const dy = ccy - cy;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId;
}

// Pure — is this viewport genuinely empty of people (the "lines but no
// cards" experience, confirmed by the investigation to be a real void
// in the layout, not a cull bug — see the audit script)? Drives the
// settle-time void-rescue chip, "any band": canvas mode and DOM mode
// share one grid, so this needs no branch for which layer currently
// owns the frame. Grid-query based (fast — same idiom as
// cardsView/findNearestCard), not diagVoidTruth's full scan: this runs
// at every gesture settle for every user, not just under `?diag=1`.
// `layoutState.layout.nodes.size === 0` (a genuinely empty tree, not a
// void within a populated one) deliberately returns false — there is no
// "nearest family" to rescue to.
function viewportIsEmpty(
  layoutState: LayoutState,
  rect: { width: number; height: number },
  s: number,
  tx: number,
  ty: number
): boolean {
  if (layoutState.layout.nodes.size === 0 || !(s > 0)) return false;
  // Velocity omitted: void detection runs at settle (inside
  // endGestureCull, after resetCullVelocity), describing the settled
  // view — never a mid-gesture one.
  const { minX, maxX, minY, maxY } = cullRect(rect.width, rect.height, s, tx, ty);
  const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
  const grid = layoutState.grid;
  const idIter: Iterable<string> = grid
    ? queryGrid(grid, minX, minY, maxX, maxY)
    : layoutState.layout.nodes.keys();
  for (const id of idIter) {
    const n = layoutState.layout.nodes.get(id);
    if (!n) continue;
    const cardLeft = n.x + slotPad;
    if (
      cardLeft + SLOT.CARD_W < minX ||
      cardLeft > maxX ||
      n.y + SLOT.CARD_H < minY ||
      n.y > maxY
    ) {
      continue;
    }
    return false;
  }
  return true;
}

interface FamilyTreeViewerV6Props {
  treeId: string;
  focusedId: string;
  // True when the current viewer is owner or admin. Forwarded to the
  // drawer to gate the privacy controls (single-person hide, hide
  // family, delete person).
  canManagePrivacy?: boolean;
  // True when the current viewer may write (owner, admin or editor).
  // Only used to word the AI panel's empty state — the panel's edit
  // proposals are gated server-side, where the role is re-read rather
  // than taken from the client.
  canEdit?: boolean;
  // The viewer's exact membership role. Used by the Share dialog to
  // decide whether the invite tab may offer the admin option — a
  // boolean like canManagePrivacy can't tell owner and admin apart.
  memberRole?: "owner" | "admin" | "editor" | "viewer";
  // Set only by the /share/{code} shell. Switches the viewer into
  // session-less read-only mode: the payload comes from
  // /api/share/{code}/payload instead of the member API (and skips the
  // IndexedDB cache, whose key would otherwise collide with a member's
  // own cached copy of the same tree), focus URLs are rooted at
  // /share/{code} instead of /t/{treeId}/tree-v6, and the view opens on
  // the scope the link was minted with — whichever of the five filter
  // modes the creator chose, not always "branch" anymore. Nothing
  // downstream needs to know share mode exists beyond reading this prop
  // — canManagePrivacy/canEdit are already false for an anonymous
  // visitor, so every write path and privacy control is already off.
  share?: {
    code: string;
    rootPersonId: string;
    mode: FilterMode;
    gensUp: number;
    gensDown: number;
    showNotes: boolean;
  };
  // The tree's AI ceiling + enabled providers (tree_ai_settings), and
  // whether the assistant is configured on this deployment at all.
  // Optional so the /share/{code} shell — which never renders the AI
  // panel or the records overlay — keeps compiling without fetching them.
  aiSettings?: TreeAiSettings;
  aiConfigured?: boolean;
  aiConfiguredProviders?: ProviderId[];
  // Which of Weerzien's paid layers this deployment holds a key for.
  // Same reasoning as aiConfiguredProviders: the tree's stored choice is
  // remembered even on a deployment that cannot honour it, and the
  // setting is shown greyed rather than silently rewritten.
  reunionProviders?: ReunionProviderAvailability;
}

// Hoisted so React doesn't see a fresh object reference per render
// and skip memo bailout in <FamilyPath>.
// NOTE: stroke-width is deliberately NOT transitioned. It now carries
// the zoom compensation that `vectorEffect="non-scaling-stroke"` used to
// do, so it changes on every cull tick during a zoom — a transition
// would leave the whole edge layer permanently mid-animation while the
// wheel moves. Colour and opacity still ease, which is what the hover
// highlight actually needs.
const FAMILY_PATH_STYLE: React.CSSProperties = {
  pointerEvents: "stroke",
  transition: "stroke 80ms linear, stroke-opacity 80ms linear",
};

// ── Card-component constants (used by <FullDetailCardWrapper>).
// Hoisted so we don't allocate per render. width/height/etc. are
// constant across every card; only the transform (position) and the
// focused modifier vary.
// NOTE: deliberately no `content-visibility: auto` here. It used to be
// set as a "skip painting off-screen cards" optimization, but the
// browser's relevancy check runs against the *composited* result of the
// canvas transform and lands a frame behind it — so during a pan, cards
// entering the viewport render blank for one frame and then pop in.
// That is the card-blanking flicker. JS culling (the grid index + the
// 200 px viewport margin + the mount cap) already bounds how many cards
// are mounted, which is the win c-v was there for.
const FULL_CARD_BASE_STYLE: React.CSSProperties = {
  position: "absolute",
  left: 0,
  top: 0,
  width: SLOT.CARD_W,
  height: SLOT.CARD_H,
};

// Frozen empties for the canvas-mode branch of the edge memo. Hoisted so
// the returned object keeps stable identities and the downstream memos
// (effectiveHoveredFamily, the stale-hover effect) bail out instead of
// re-running once per cull tick for a layer that isn't rendered.
const EMPTY_FAMILY_PATHS: BuiltFamilyPath[] = [];
const EMPTY_ENDED_LABELS: EndedLabel[] = [];
const EMPTY_FAMILY_KEYS = new Set<string>();

// One <path> per family. Memoized: with stable handler refs from the
// parent, flipping `effectiveHoveredFamily` from key A → key B only
// re-renders the two paths whose isHovered/isOther flipped instead of
// reconciling all ~3k family paths every time hover/pin changes.
interface FamilyPathProps {
  familyKey: string;
  d: string;
  isHovered: boolean;
  isOther: boolean;
  // Screen-px-to-canvas-px multiplier for stroke widths; see the note
  // on `strokeScale` in the visibleEdges memo.
  strokeScale: number;
  // Coarse (touch) pointer: also render an invisible fat twin of the
  // path so the tap-to-pin fallback is actually hittable — the visible
  // stroke is ~1.5 screen px, which no finger lands on. Not rendered
  // for mouse users: a 14px invisible stroke would steal pan-starts in
  // dense areas.
  coarsePointer: boolean;
  onEnter: (key: string) => void;
  onLeave: () => void;
  onClick: (key: string) => void;
}
const FamilyPath = memo(function FamilyPath({
  familyKey,
  d,
  isHovered,
  isOther,
  strokeScale,
  coarsePointer,
  onEnter,
  onLeave,
  onClick,
}: FamilyPathProps) {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onClick(familyKey);
  };
  return (
    <>
      {coarsePointer ? (
        <path
          d={d}
          data-line="true"
          fill="none"
          stroke="transparent"
          strokeWidth={14 * strokeScale}
          strokeLinecap="butt"
          style={FAMILY_PATH_STYLE}
          onClick={handleClick}
        />
      ) : null}
      <path
        d={d}
        data-line="true"
        fill="none"
        stroke={isHovered ? "#2563eb" : "#94a3b8"}
        strokeWidth={(isHovered ? 2.5 : 1.5) * strokeScale}
        strokeOpacity={isOther ? 0.18 : 1}
        strokeLinecap="butt"
        style={FAMILY_PATH_STYLE}
        onPointerEnter={() => onEnter(familyKey)}
        onPointerLeave={onLeave}
        onClick={handleClick}
      />
    </>
  );
});

// Full-detail card wrapper. Memoized so a card whose position/focus
// hasn't changed doesn't re-render when the parent's `cardsView` memo
// re-runs after a pan. Inside, the existing PersonCard remains
// React.memo'd (see components/tree/PersonCard.tsx).
interface FullDetailCardWrapperProps {
  left: number;
  top: number;
  person: TreePerson;
  focused: boolean;
  onFocus: (id: string) => void;
  hintCount?: number;
  hintCountLabel?: string;
}
const FullDetailCardWrapper = memo(function FullDetailCardWrapper({
  left,
  top,
  person,
  focused,
  onFocus,
  hintCount,
  hintCountLabel,
}: FullDetailCardWrapperProps) {
  const style: React.CSSProperties = {
    ...FULL_CARD_BASE_STYLE,
    transform: `translate3d(${left}px, ${top}px, 0)`,
  };
  return (
    <div data-node="true" style={style}>
      <PersonCard
        person={person}
        focused={focused}
        inLineage={false}
        dimmed={false}
        onFocus={onFocus}
        hintCount={hintCount}
        hintCountLabel={hintCountLabel}
      />
    </div>
  );
});

export function FamilyTreeViewerV6({
  treeId,
  focusedId,
  canManagePrivacy = false,
  canEdit = false,
  memberRole = "viewer",
  share,
  aiSettings = TREE_AI_DEFAULTS,
  aiConfigured = false,
  aiConfiguredProviders = [],
  reunionProviders = NO_REUNION_PROVIDERS,
}: FamilyTreeViewerV6Props) {
  // Focus is URL-driven: clicking a card mutates the URL via
  // `history.pushState` (cheap — no Next.js re-route, no RSC fetch) and
  // updates `currentFocusId` locally. The route component's `focusedId`
  // prop only changes when the user lands here from another route or
  // refreshes; we sync it back into `currentFocusId` via the
  // setState-during-render pattern below so external URL changes (Next
  // Link to a different focal, deep-link reload, etc.) still take effect.
  const t = useT();
  const sessionScope = useQueryScope();
  // Render-time device signals. Layout (mount cap) follows the md:
  // width boundary; input affordances (fat connector hit strokes)
  // follow pointer coarseness — see useMediaQuery.ts for why they are
  // two different questions. Breakpoint crossings are rare, so the
  // re-render they cost is irrelevant.
  const isMobileLayout = useIsMobile();
  const coarsePointer = useIsCoarsePointer();
  // ?placement=v4|v5 — A/B the placement engine on the real tree during
  // the V5 burn-in (the debug-v2 page has the same flag). Omitted, or
  // any other value, falls through to the pipeline default. Delete this
  // together with placement-v4.ts once v5 is locked in.
  const searchParams = useSearchParams();
  const placementParam = searchParams?.get("placement");
  const placement =
    placementParam === "v4" || placementParam === "v5"
      ? placementParam
      : undefined;
  // ?packing=on|off — kill switch for leftover-component packing in
  // "everyone" mode. `off` restores the behaviour where anyone the
  // focal-anchored classifier could not reach was simply absent from the
  // canvas, which is the A/B control for the completeness fix.
  const packingParam = searchParams?.get("packing");
  const packing =
    packingParam === "on" || packingParam === "off" ? packingParam : undefined;
  const [serverFocusedId, setServerFocusedId] = useState(focusedId);
  const [currentFocusId, setCurrentFocusId] = useState(() => focusFromTreePath(
    typeof window === "undefined" ? "" : window.location.pathname,
    share ? `/share/${share.code}` : `/t/${treeId}/tree-v6`,
    focusedId,
  ));
  // Inspecting a card must not change the root used by the layout worker.
  const [inspectedPersonId, setInspectedPersonId] = useState<string | null>(null);
  const selectedPersonId = inspectedPersonId ?? currentFocusId;
  const selectedPersonIdRef = useRef(selectedPersonId);
  useEffect(() => {
    selectedPersonIdRef.current = selectedPersonId;
  }, [selectedPersonId]);
  // Visit trail — the breadcrumb behind the "Back to …" control. Oldest
  // first, person in view last. `trailRef` mirrors it so
  // `navigateToFocus` can read the current trail without taking it as a
  // dependency (its identity is baked into every card's onClick).
  const [trail, setTrail] = useState<string[]>(() => typeof window === "undefined"
    ? [currentFocusId]
    : trailFromHistoryState(window.history.state, currentFocusId));
  const trailRef = useRef<string[]>(trail);
  // Same trick for the focal: lets navigateToFocus short-circuit a click
  // on the person already in view without re-creating the callback.
  const currentFocusIdRef = useRef(currentFocusId);
  useEffect(() => {
    currentFocusIdRef.current = currentFocusId;
  }, [currentFocusId]);
  const [base, setBase] = useState<BaseState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing,setRefreshing]=useState(false);
  const [refreshFailed,setRefreshFailed]=useState(false);
  const hasContent=useRef(false);
  useEffect(()=>{hasContent.current=!!base;},[base]);
  // ?view= / ?gensUp= / ?gensDown= — the toolbar's own state, kept in the
  // URL. Not a debug flag like the two above: a view someone arranged is
  // a thing they want to hand over. Reload keeps it, a pasted link opens
  // on the same family, and the print route can be handed the view that
  // is actually on screen instead of guessing at it.
  const [mode, setMode] = useState<FilterMode>(() => {
    const v = searchParams?.get("view");
    if (isFilterMode(v)) return v;
    return share ? share.mode : "production";
  });
  const [gensUp, setGensUp] = useState<number>(() => {
    const v = searchParams?.get("gensUp");
    if (v != null) return clampGens(v, GENS_UP_MIN, GENS_UP_MAX, DEFAULT_GENS_UP);
    return share
      ? clampGens(String(share.gensUp), GENS_UP_MIN, GENS_UP_MAX, DEFAULT_GENS_UP)
      : DEFAULT_GENS_UP;
  });
  const [gensDown, setGensDown] = useState<number>(() => {
    const v = searchParams?.get("gensDown");
    if (v != null) return clampGens(v, GENS_DOWN_MIN, GENS_DOWN_MAX, DEFAULT_GENS_DOWN);
    return share
      ? clampGens(String(share.gensDown), GENS_DOWN_MIN, GENS_DOWN_MAX, DEFAULT_GENS_DOWN)
      : DEFAULT_GENS_DOWN;
  });
  // ?open=share|ask-ai|colorize|model3d — the header Tools menu's way of
  // landing here with a dialog/section already open instead of just the
  // person. Read once, the same one-time-initializer idiom as mode/gensUp/
  // gensDown above; consumed and cleared by the effect below rather than
  // re-derived every render, so navigating to a different person
  // afterwards doesn't keep re-triggering it.
  const [pendingOpen, setPendingOpen] = useState<string | null>(
    () => searchParams?.get("open") ?? null
  );
  const drawerScrollToSection: "photos" | "model3d" | null =
    pendingOpen === "colorize" ? "photos" : pendingOpen === "model3d" ? "model3d" : null;
  const openShareOnMount = pendingOpen === "share";
  // Write the three back on change. replaceState rather than router.push:
  // the layout is already recomputing from state, so a navigation would
  // only re-run the page for a result that is already on screen — and it
  // would put every slider tick in the back button. Defaults are deleted
  // rather than written, so an untouched toolbar leaves a clean URL.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const set = (k: string, v: string, isDefault: boolean) => {
      if (isDefault) url.searchParams.delete(k);
      else url.searchParams.set(k, v);
    };
    set("view", mode, mode === (share?.mode ?? "production"));
    set("gensUp", String(gensUp), gensUp === DEFAULT_GENS_UP);
    set("gensDown", String(gensDown), gensDown === DEFAULT_GENS_DOWN);
    if (url.href !== window.location.href) {
      window.history.replaceState(null, "", url);
    }
  }, [mode, gensUp, gensDown, share?.mode]);
  // Owner/admin-only "show hidden" toggle — mirrors the framework
  // viewer. When on, the loader re-fetches with includeHidden=1 so
  // hidden persons reappear (rendered at 0.45 opacity by the card).
  // Unprivileged viewers never see the control; the API still gates
  // the flag server-side via can_manage_privacy().
  const [showHidden, setShowHidden] = useState(false);
  const viewportIdentity = `${currentFocusId}:${mode}:${gensUp}:${gensDown}:${showHidden}:${placement}:${packing}`;
  const viewportMemory = useMemo(() => sessionViewSlot<{
    s:number; tx:number; ty:number; canvasW:number; canvasH:number;
    width:number; height:number; selectedId:string; drawerOpen:boolean; peekOpen:boolean;
  }>(share ? null : sessionScope, `tree-viewport:${viewportIdentity}`),
  [share, sessionScope, viewportIdentity]);
  const viewportKey = viewportMemory.key ?? viewportIdentity;
  const loadedVisibility=useRef(showHidden);
  // Deferred slider values: the input thumb and toolbar number track
  // `gensUp` / `gensDown` eagerly so dragging feels instant, but the
  // expensive layout recompute reads the deferred values so React can
  // schedule it at low priority. Without this, every slider tick fires
  // a fresh worker post and the canvas thrashes.
  const gensUpDeferred = useDeferredValue(gensUp);
  const gensDownDeferred = useDeferredValue(gensDown);
  const layoutIdentity = `${currentFocusId}:${mode}:${gensUpDeferred}:${gensDownDeferred}:${showHidden}:${placement}:${packing}`;
  const [query, setQuery] = useState("");
  // Deferred query for the linear-scan search filter — keystrokes
  // update the input immediately, the filter lags behind one tick.
  const queryDeferred = useDeferredValue(query);
  // Hovered family for the highlight overlay. `null` when nothing is
  // hovered; otherwise the parents-key string of the family whose
  // connectors should be highlighted while the rest dim to 18%.
  // Declared up here (rather than next to its only usage) so
  // `navigateToFocus` below can clear it before route-change.
  const [hoveredFamily, setHoveredFamily] = useState<string | null>(null);
  // Click-pinned family — survives pointer-leave so the user can study
  // a relationship without keeping the cursor on the line. Hover wins
  // when both are set (lets the user preview a different family); on
  // pointer-leave the pin re-asserts. Cleared by clicking another line,
  // clicking a card (via navigateToFocus), or clicking empty background.
  const [pinnedFamily, setPinnedFamily] = useState<string | null>(null);
  // Drawer is open by default so deep-links to /tree-v6/{personId} land
  // with the focused person's details visible. Click on another card
  // re-opens it; the user can dismiss with the × button or Escape.
  const [initialViewport] = useState(() => viewportMemory.read());
  const [drawerOpen, setDrawerOpen] = useState(initialViewport?.drawerOpen ?? true);
  // Phone-only compact bar for the focused person (PersonPeekBar): on a
  // card tap it takes the place the auto-opened drawer has on desktop,
  // with the full drawer sheet one "Details" tap away.
  const [peekOpen, setPeekOpen] = useState(initialViewport?.peekOpen ?? false);
  // On a phone the default-open drawer would cover the whole tree as an
  // 85dvh sheet on first paint — collapse it to the peek bar once, on
  // mount. (An effect rather than a lazy initial state so SSR/hydration
  // always agree on the desktop markup.)
  useEffect(() => {
    if (matchesMobileLayout() && !initialViewport) {
      setDrawerOpen(false);
      setPeekOpen(true);
    }
  }, [initialViewport]);
  // Phone-only sheet holding the view filter + generation sliders +
  // show-hidden — the controls the desktop toolbar shows inline.
  const [mobileViewOpen, setMobileViewOpen] = useState(false);
  // "Ask AI" panel. Shares the right-hand slot with the drawer rather
  // than stacking beside it — two 360px panels leave a 13k-person canvas
  // with nothing to render into on a laptop.
  const [aiOpen, setAiOpen] = useState(false);
  // Mirrored into a ref so navigateToFocus — whose identity is baked
  // into every card's onClick — can read it without taking it as a
  // dependency and re-creating 13,000 handlers on every toggle.
  const aiOpenRef = useRef(aiOpen);
  useEffect(() => {
    aiOpenRef.current = aiOpen;
  }, [aiOpen]);
  // Bumped after a confirmed AI edit that changes the shape of the tree
  // (a new person, a new relation). It forces the loader below to skip
  // the IndexedDB copy and re-read from the server, because those edits
  // land server-side and the local payload has no way to guess the new
  // row's id or its decoded dates.
  const [reloadKey, setReloadKey] = useState(0);
  const reloadTree = useCallback(() => setReloadKey((n) => n + 1), []);
  useEffect(()=>{
    const changed=(event:Event)=>{if((event as CustomEvent).detail?.treeId===treeId)reloadTree();};
    window.addEventListener('tree-graph-invalidated',changed);
    return ()=>window.removeEventListener('tree-graph-invalidated',changed);
  },[treeId,reloadTree]);
  // Vondsten badge counts: person id -> unreviewed find count. Fetched
  // once (see the effect below); bumped by hintsRefreshKey after the
  // records overlay closes with something decided, same "reload on
  // close" shape reloadTree already has for the payload itself.
  const [hintCounts, setHintCounts] = useState<Map<string, number>>(new Map());
  const [hintsRefreshKey, setHintsRefreshKey] = useState(0);
  // Hoisted rather than written inline at the JSX call sites: these are
  // the ONLY unstable props either panel receives, and both panels are
  // memo()'d at their source module. An inline arrow here would defeat
  // the shallow compare and re-render a 3.2k-line drawer on every
  // viewport bump.
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    // On a phone the person is still focused — drop back to the peek
    // bar rather than leaving no trace of the selection.
    if (matchesMobileLayout()) setPeekOpen(true);
  }, []);
  const closeAi = useCallback(() => setAiOpen(false), []);
  // Acts on ?open=… once. Declared after the mobile-collapse effect above
  // (and runs after it, same commit) so an explicit "open=colorize" etc.
  // from the nav wins over that effect's default mobile drawer-collapse —
  // "ask-ai" mirrors the toolbar button's own open logic exactly.
  useEffect(() => {
    if (!pendingOpen) return;
    if (pendingOpen === "ask-ai" && !share) {
      setAiOpen(true);
      setDrawerOpen(false);
      setPeekOpen(false);
    } else if (pendingOpen === "colorize" || pendingOpen === "model3d") {
      setDrawerOpen(true);
      setPeekOpen(false);
    }
    // "share" needs no state here — ShareDialog reads openShareOnMount.
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("open");
      window.history.replaceState(null, "", url);
    }
    setPendingOpen(null);
    // Deliberately mount-only: pendingOpen is a one-time snapshot of the
    // URL this component was navigated to with, not a value to react to
    // on every change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The tree's AI ceiling + providers, seeded from the server prop and
  // updated in place when the mode popup's admin section saves a change
  // — so every reader of it (this component, the chat panel, the records
  // overlay) sees the new ceiling without a page reload.
  const [treeAi, setTreeAi] = useState<TreeAiSettings>(aiSettings);
  // Everyone's own working mode for record-plan review, clamped by the
  // ceiling above. Starts at the ceiling, same as RecordReviewPanel's
  // standalone switcher does today.
  const [aiSessionMode, setAiSessionMode] = useState<ApplyMode>(aiSettings.applyMode);
  const handleSessionModeChange = useCallback(
    (mode: ApplyMode) => setAiSessionMode(clampMode(mode, treeAi.applyMode)),
    [treeAi.applyMode]
  );
  const handleTreeAiSaved = useCallback((next: TreeAiSettings) => {
    setTreeAi(next);
    // A ceiling lowered mid-session re-clamps silently; an already-open
    // review panel keeps whatever mode it started with, same as the
    // standalone page always behaved.
    setAiSessionMode((prev) => clampMode(prev, next.applyMode));
  }, []);
  // Records overlay. Shares no slot with the drawer/chat panel — it's a
  // full dialog over the canvas, not a right-hand pane.
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [recordsFocusId, setRecordsFocusId] = useState<string | null>(null);
  // Set only when the overlay was opened from a specific find's Review
  // button — cleared on close so the next ordinary open never re-resolves
  // a stale hint.
  const [recordsHintId, setRecordsHintId] = useState<string | null>(null);
  const closeRecords = useCallback(() => {
    setRecordsOpen(false);
    setRecordsHintId(null);
    // The badge count is stale the moment the overlay could have decided
    // one; re-fetching unconditionally is one small request, not worth
    // threading "did anything actually change" through onTreeChanged too.
    setHintsRefreshKey((n) => n + 1);
  }, []);
  const openRecordsForPerson = useCallback((personId: string) => {
    setRecordsFocusId(personId);
    setRecordsOpen(true);
  }, []);
  // Weerzien. A separate full-screen overlay, opened from the drawer's
  // header for anyone the record says has died. Held by id rather than by
  // person object so a payload refresh underneath doesn't strand the
  // scene on a stale copy.
  const [reunionPersonId, setReunionPersonId] = useState<string | null>(null);
  const openReunionForPerson = useCallback((personId: string) => {
    setReunionPersonId(personId);
  }, []);
  const closeReunion = useCallback(() => setReunionPersonId(null), []);
  const openRecordsForHint = useCallback((hintId: string, personId: string) => {
    setRecordsFocusId(personId);
    setRecordsHintId(hintId);
    setRecordsOpen(true);
  }, []);
  // The chat panel's "Records" button has no specific person in mind —
  // it means "the one I'm looking at right now". Reads the ref rather
  // than closing over currentFocusId so the callback stays stable.
  const openRecordsForFocus = useCallback(() => {
    setRecordsFocusId(selectedPersonIdRef.current);
    setRecordsOpen(true);
  }, []);
  // Same hoisting rule as above: an inline object literal at the drawer's
  // shareContext prop would be a fresh identity every render, defeating
  // memo() and restarting the notes-fetch effect on every viewport bump.
  // `share` itself is a stable prop reference for the page's lifetime
  // (set once by the server-rendered /share/{code} shell, never
  // recreated by client-side pan/zoom state), so keying on it directly
  // is both correct and exhaustive-deps clean.
  const drawerShareContext = useMemo(
    () => (share ? { code: share.code, showNotes: share.showNotes } : undefined),
    [share]
  );
  // Custom filter dropdown — replaces the native <select> so each option
  // can carry its own info button. Closes on outside-click or Escape.
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!filterOpen) return;
    // pointerdown so a scroll-starting touch on phones also closes it.
    const onDown = (e: PointerEvent) => {
      const node = filterRef.current;
      if (node && !node.contains(e.target as Node)) setFilterOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilterOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [filterOpen]);

  // Diagnostic mode — gated by `?diag=1` in the URL. Switches the SVG
  // family-path rendering to per-edge mode (one <path> per RoutedEdge
  // with data-edge-kind/data-family-key/data-points attrs) so we can
  // inspect WHICH edges are missing in the "some lines invisible"
  // bug. Also enables a console group + a toolbar bbox/oob strip.
  // Pure no-op for normal users.
  const diag = useMemo(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("diag"),
    []
  );

  // Frame-time meter — gated by `?perf=1`, deliberately separate from
  // `?diag=1` (diag unwindows the whole SVG edge layer onto an
  // unrelated code path, so measuring under it would profile the wrong
  // renderer). Pure no-op for normal users.
  const perf = useMemo(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("perf"),
    []
  );

  // Sync `currentFocusId` to the `focusedId` prop whenever the prop
  // changes externally — Next.js re-routing on initial load, deep-link
  // refresh, etc. Uses the React docs' "track previous prop in state,
  // conditionally setState during render" pattern, which is permitted
  // for prop-derived state and dodges the project's
  // react-hooks/set-state-in-effect lint rule. Also resets hover so a
  // path key from the old layout can't dim the new one (the 1.12.png
  // bug — defense-in-depth on top of `navigateToFocus`'s explicit clear
  // and the `effectiveHoveredFamily` validation memo below).
  if (focusedId !== serverFocusedId) {
    setInspectedPersonId(null);
    setServerFocusedId(focusedId);
    setCurrentFocusId(focusedId);
    setHoveredFamily(null);
    setPinnedFamily(null);
    // Keep the trail when it already ends at the new focal — that's the
    // popstate case, where our own handler restored the right breadcrumb
    // moments before the prop caught up. A prop change to anywhere else
    // is a genuine route entry (deep link, Link from another page), so
    // the trail starts over at that person.
    if (trailRef.current[trailRef.current.length - 1] !== focusedId) {
      trailRef.current = [focusedId];
      setTrail([focusedId]);
    }
  }

  // Focus is URL-driven but client-rendered: `pushState` updates the
  // address bar (shareable URL, back-button works) without triggering
  // a Next.js re-route — no RSC fetch, no server component re-run, no
  // payload re-fetch. The new focal is applied locally via
  // `setCurrentFocusId`; the worker recomputes layout for it.
  const navigateToFocus = useCallback(
    (personId: string) => {
      setInspectedPersonId(null);
      setHoveredFamily(null);
      setPinnedFamily(null);
      // While the AI panel has the right-hand slot, clicking a card
      // moves the focus without evicting the conversation — the panel
      // tracks the focal person, so "and her mother?" keeps working.
      const keepAi = aiOpenRef.current;
      // On a phone a card tap answers with the compact peek bar instead
      // of the full drawer sheet — an 85dvh panel on every tap would
      // bury the canvas the user is exploring.
      const openPersonUi = () => {
        if (matchesMobileLayout()) setPeekOpen(true);
        else setDrawerOpen(true);
      };
      // Re-clicking the person already in view: re-open the drawer, but
      // don't stack a duplicate history entry for a focal that didn't
      // move.
      if (personId === currentFocusIdRef.current) {
        if (!keepAi) openPersonUi();
        return;
      }
      setCurrentFocusId(personId);
      if (!keepAi) openPersonUi();
      const nextTrail = appendToTrail(trailRef.current, personId);
      trailRef.current = nextTrail;
      setTrail(nextTrail);
      // Carry the query string across focus changes so a ?placement=
      // A/B session survives clicking from card to card.
      const qs = window.location.search;
      // The trail rides in the history entry's state, so browser
      // back/forward restore the breadcrumb that belonged to *that*
      // entry rather than whatever the user clicked most recently.
      const base = share ? `/share/${share.code}` : `/t/${treeId}/tree-v6`;
      window.history.pushState(
        { ftTrail: nextTrail },
        "",
        `${base}/${personId}${qs}`
      );
    },
    [treeId, share, showHidden]
  );

  const inspectPerson = useCallback((personId: string) => {
    setInspectedPersonId(personId);
    setHoveredFamily(null);
    setPinnedFamily(null);
    if (!aiOpenRef.current) {
      if (matchesMobileLayout()) setPeekOpen(true);
      else setDrawerOpen(true);
    }
  }, []);

  // Sync `currentFocusId` when the user navigates with the browser
  // back/forward buttons. `pushState` doesn't fire popstate, but the
  // browser's back/forward does — we read the personId out of the URL
  // and apply it. UUID length check is a sanity guard against
  // unexpected URL shapes.
  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      const basePath = share ? `/share/${share.code}` : `/t/${treeId}/tree-v6`;
      const id = focusFromTreePath(window.location.pathname, basePath, "");
      if (!id) {
        // A share URL with no person segment (back to /share/{code}
        // itself) ends in the share code, not a person id — land on the
        // shared root rather than ignoring the event.
        if (!share || window.location.pathname.replace(/\/$/, "") !== basePath) return;
        setInspectedPersonId(null);
        setCurrentFocusId(share.rootPersonId);
        trailRef.current = [share.rootPersonId];
        setTrail([share.rootPersonId]);
        return;
      }
      setInspectedPersonId(null);
      setCurrentFocusId(id);
      // Restore the breadcrumb stored on the entry we landed on. Entries
      // Next.js wrote itself (the initial load) carry no trail — those
      // restart at the person in the URL.
      const restored = trailFromHistoryState(e.state, id);
      trailRef.current = restored;
      setTrail(restored);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [share, treeId]);

  // Imperative pan/zoom state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const [scaleDisplay, setScaleDisplay] = useState(100);
  // Tree canvas. Held imperatively so the per-frame transform path can
  // repaint it without a React render — see applyTransform below.
  const treeCanvasRef = useRef<TreeCanvasHandle | null>(null);
  // Stable reader for the canvas's draw loop. Must not be recreated per
  // render: TreeCanvas keys its imperative handle off it.
  const readView = useCallback(
    () => ({ s: scaleRef.current, tx: txRef.current, ty: tyRef.current }),
    []
  );

  // ── premium-feel pan/zoom state ──────────────────────────────────
  // Active rAF id for tween OR inertia. Only one runs at a time;
  // cancelling is the sync point for "user interrupted".
  const rafRef = useRef<number | null>(null);
  // Idle timer fired after the last wheel event — when it fires we
  // assume the trackpad gesture ended and can spring back / start
  // pan inertia.
  const wheelIdleRef = useRef<number | null>(null);
  // Velocity accumulator for trackpad pan (no pointerup, so we track
  // it during wheel events).
  const wheelPanVelRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  // Cursor position in viewport coords — used by spring-back so the
  // springed scale anchors near the cursor instead of jumping origin.
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  // Velocity sampling ring for pointer-pan inertia.
  const velSamplesRef = useRef<Array<{ dx: number; dy: number; t: number }>>(
    []
  );

  // Viewport version counter — bumped on every pan/zoom so cards
  // re-derive their visible set. Three-rate scheduling:
  //   - idle / one-off: rAF (60 Hz) — a single transform change
  //     re-culls on the next frame.
  //   - active gesture OR in-flight animation: setTimeout (~6 Hz) —
  //     the canvas transform updates at 60 Hz via writeTransform; only
  //     the React cull lags. The 200 px viewport margin keeps cards
  //     mounted between refreshes. Whoever opened the window closes it
  //     (endGestureCull) with one immediate bump so the cull snaps to
  //     the final viewport.
  //   - emergency, mid-gesture: at input rate, checked every applyTransform
  //     but rate-limited to EMERGENCY_MIN_INTERVAL_MS — pulls a cull tick
  //     forward when the 200px margin is about to be outrun before the
  //     next ~6 Hz tick would refresh it (see runwayPx/shouldEmergencyCull
  //     in viewport-cull.ts, and scheduleViewBump below). The ~6 Hz rate
  //     is a ceiling now, not the only cadence.
  // Tweens (animateTo) and fling inertia (startInertia) count as
  // "active": at 13k people a 60 Hz re-render of every mounted card and
  // every edge path is the flicker, and the transform is composited
  // regardless of whether React re-renders.
  const [viewVer, setViewVer] = useState(0);
  const viewVerRafRef = useRef<number | null>(null);
  const gestureActiveRef = useRef(false);
  // True once a settled view holds zero people while the layout itself
  // is non-empty — drives the void-rescue chip. Computed at settle
  // (inside `endGestureCull`, so every pan/zoom/tween/fling ending gets
  // one check) rather than every frame: the settled viewport is the
  // only one the user actually sees for more than an instant, and nodes
  // don't move mid-gesture, so re-checking every frame would just
  // re-derive the same answer at 60 Hz for free.
  const [isVoid, setIsVoid] = useState(false);
  // True while TreeCanvas owns the frame (below LOW_DETAIL_EXIT_SCALE,
  // with hysteresis — see `nextBand`) and the DOM card layer mounts
  // nobody. Mirrored out of the `canvasMode` memo so the pointer
  // handlers (which run between renders) can branch on it.
  const canvasModeRef = useRef(false);
  // Derived from `scaleDisplay` rather than from a ref read inside the
  // card memo, so the DOM card layer, the SVG edge layer and the canvas
  // can never disagree about which of them owns the frame. `scaleDisplay`
  // updates exactly at cull rate (see syncScaleDisplay below), which is
  // also when the card layer re-derives — the swap therefore lands in a
  // single render.
  const canvasMode = useMemo(() => {
    const s = scaleDisplay / 100;
    const inCanvas = nextBand(canvasModeRef.current, s);
    canvasModeRef.current = inCanvas;
    return inCanvas;
  }, [scaleDisplay]);
  // Diagnostics for the ?diag=1 strip. Refs, not state: writing state
  // from the cull would re-trigger the cull.
  //
  // The pair that matters is candidates-vs-mounted. Equal means the
  // viewport genuinely holds that many cards and every one of them is on
  // screen; mounted < candidates means the mount cap is biting and the
  // centre-priority sort is dropping the periphery. Wall-clock timing is
  // deliberately not measured here — `performance.now()` in a memo body
  // is an impure render call, which the project's purity lint rejects,
  // and rightly.
  const cardCandidatesRef = useRef(0);
  const mountedCardsRef = useRef(0);
  const cullTimerRef = useRef<number | null>(null);
  // Pan velocity feeding the leading-edge cull lookahead (see
  // viewport-cull.ts) — screen px/ms of d(tx)/dt, d(ty)/dt, sampled once
  // per cull tick from the transform's own delta since the last sample.
  // `lastCullViewRef` is that last sample's stamp; null means "no stamp
  // yet" (mount, or just reset), which `sampleCullVelocity` treats as a
  // zero-velocity baseline rather than a huge bogus delta.
  const lastCullViewRef = useRef<{ tx: number; ty: number; s: number; t: number } | null>(
    null
  );
  const cullVelRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  // Params of the cull rect actually committed by the last cull tick
  // (regular, idle, or emergency) — see recordCullRectParams below. Lets
  // the emergency check rebuild that exact rect later (via cullRect) and
  // measure how much runway is left against the CURRENT, live transform,
  // without re-deriving it from component state on every input event.
  const lastCullRectParamsRef = useRef<CulledViewStamp | null>(null);
  // performance.now() of the last emergency (out-of-band) cull — rate-
  // limits emergencies to EMERGENCY_MIN_INTERVAL_MS apart. -Infinity so
  // the very first emergency of a gesture is never blocked by this guard.
  const lastEmergencyTsRef = useRef(-Infinity);
  // ?diag=1 counter only — how many emergency culls have fired this
  // session. Ref, not state: reading it shouldn't trigger a render.
  const emergencyCullsRef = useRef(0);
  // Zero the velocity and re-stamp from the current transform. Called at
  // gesture start (so the first tick doesn't measure a multi-minute-old
  // stamp as "velocity") and at settle (so the snap-to-final-viewport cull
  // never carries a stale lookahead into the idle rect).
  const resetCullVelocity = useCallback(() => {
    cullVelRef.current.vx = 0;
    cullVelRef.current.vy = 0;
    lastCullViewRef.current = {
      tx: txRef.current,
      ty: tyRef.current,
      s: scaleRef.current,
      t: performance.now(),
    };
  }, []);
  // Sample velocity from the delta since the last stamp, then advance the
  // stamp. Zeroed if scale moved more than 2% between stamps: a pinch or
  // wheel-zoom changes tx/ty via anchor arithmetic, not panning, and that
  // motion is not something the leading edge should extend toward.
  const sampleCullVelocity = useCallback(() => {
    const now = performance.now();
    const prev = lastCullViewRef.current;
    const tx = txRef.current;
    const ty = tyRef.current;
    const s = scaleRef.current;
    if (!prev) {
      lastCullViewRef.current = { tx, ty, s, t: now };
      return;
    }
    const dt = now - prev.t;
    const scaleDelta = prev.s > 0 ? Math.abs(s - prev.s) / prev.s : 0;
    if (dt > 0 && scaleDelta <= 0.02) {
      cullVelRef.current.vx = (tx - prev.tx) / dt;
      cullVelRef.current.vy = (ty - prev.ty) / dt;
    } else {
      cullVelRef.current.vx = 0;
      cullVelRef.current.vy = 0;
    }
    lastCullViewRef.current = { tx, ty, s, t: now };
  }, []);
  // Snapshot of the cull rect a cull tick is about to commit — called at
  // every path that bumps viewVer for a re-cull (regular gesture tick,
  // emergency, idle rAF, gesture end). The emergency check rebuilds this
  // exact rect later (via cullRect) to measure runway against the live
  // transform; see viewport-cull.ts's runwayPx.
  const recordCullRectParams = useCallback(() => {
    const vpRect = rectRef.current;
    if (!vpRect) return;
    lastCullRectParamsRef.current = {
      vpW: vpRect.width,
      vpH: vpRect.height,
      s: scaleRef.current,
      tx: txRef.current,
      ty: tyRef.current,
      vx: cullVelRef.current.vx,
      vy: cullVelRef.current.vy,
    };
  }, []);
  // Idempotent gesture-start marker: on the false→true transition, sets
  // the active flag AND resets the velocity baseline, so every gesture
  // entry point (tween, inertia, wheel, pointerdown) measures velocity
  // from its own start instead of whatever the last gesture left behind.
  // Genuinely idempotent while already active — onWheel calls this on
  // EVERY tick of a continuous trackpad pan, and re-stamping the baseline
  // on each of those would shrink the sample window to one wheel event
  // instead of the full ~160 ms between cull ticks.
  const beginGestureCull = useCallback(() => {
    if (gestureActiveRef.current) return;
    gestureActiveRef.current = true;
    resetCullVelocity();
  }, [resetCullVelocity]);
  // Shows the canvas skeleton underlay (see TreeCanvas's doc comment) —
  // deliberately NOT folded into beginGestureCull/onPointerDown: a plain
  // click must cause zero visible change (at 4K near the DOM/canvas
  // handover the mount cap sheds ~100 periphery cards, whose skeletons
  // would otherwise flash in for a tap). Callers show it once they know
  // the gesture is an actual pan/zoom, not a click. No canvasMode gate —
  // in the canvas band `active` already wins (see `draw()`'s gating), so
  // this is a harmless no-op there, and a gesture that crosses INTO the
  // DOM band mid-flight is covered the instant `active` flips.
  const showGestureUnderlay = useCallback(() => {
    treeCanvasRef.current?.setUnderlay(true);
  }, []);
  // Last view key a cull tick actually bumped viewVer for — see
  // cullKeyOf. Lets scheduleViewBump skip a tick whose view is
  // indistinguishable from the one already rendered (a slow drag inside
  // one 100px cell, or a zoom that didn't move the rounded percentage).
  const lastCullKeyRef = useRef<string | null>(null);
  // The toolbar's zoom percentage. Deliberately NOT updated from
  // `applyTransform`: that runs once per animation frame, and a setState
  // there re-rendered this whole component at ~60 Hz for the entire
  // duration of every zoom — on top of the cull it was already
  // scheduling. The percentage is a readout, not a control, so it rides
  // along with the cull tick (≤6 Hz during a gesture, one final snap at
  // gesture end) and React batches it into that same render.
  const syncScaleDisplay = useCallback(() => {
    const pct = Math.round(scaleRef.current * 100);
    setScaleDisplay((prev) => (prev !== pct ? pct : prev));
  }, []);
  const scheduleViewBump = useCallback(() => {
    if (gestureActiveRef.current) {
      // Emergency escape hatch: GESTURE_CULL_MS is a ceiling, not the only
      // cadence. Checked at input rate (every applyTransform, i.e. every
      // pointermove/wheel/animation frame) so a violent flick can pull the
      // next cull tick forward instead of waiting out the throttle. Not
      // needed in the canvas band — TreeCanvas repaints every frame there,
      // so there's no DOM cull to outrun.
      if (!canvasModeRef.current) {
        const vpRect = rectRef.current;
        const stamp = lastCullRectParamsRef.current;
        const sample = lastCullViewRef.current;
        if (vpRect && stamp && sample) {
          const now = performance.now();
          const sampleDtMs = now - sample.t;
          if (sampleDtMs > 0) {
            const speedPxPerMs =
              Math.hypot(txRef.current - sample.tx, tyRef.current - sample.ty) /
              sampleDtMs;
            const stampedRect = cullRect(
              stamp.vpW,
              stamp.vpH,
              stamp.s,
              stamp.tx,
              stamp.ty,
              stamp.vx,
              stamp.vy
            );
            const runway = runwayPx(
              stampedRect,
              vpRect.width,
              vpRect.height,
              scaleRef.current,
              txRef.current,
              tyRef.current
            );
            if (
              shouldEmergencyCull({
                runwayPx: runway,
                speedPxPerMs,
                sampleDtMs,
                msSinceLastEmergency: now - lastEmergencyTsRef.current,
              })
            ) {
              lastEmergencyTsRef.current = now;
              if (cullTimerRef.current !== null) {
                clearTimeout(cullTimerRef.current);
                cullTimerRef.current = null;
              }
              syncScaleDisplay();
              sampleCullVelocity();
              // Unconditional, like endGestureCull: an emergency by
              // definition means the view moved enough to matter, so the
              // usual "did the rounded view actually change" skip doesn't
              // apply here.
              lastCullKeyRef.current = cullKeyOf(
                txRef.current,
                tyRef.current,
                scaleRef.current,
                vpRect.width
              );
              recordCullRectParams();
              emergencyCullsRef.current += 1;
              setViewVer((v) => v + 1);
              // The next applyTransform re-enters this function with
              // cullTimerRef cleared, so a fresh GESTURE_CULL_MS timer gets
              // scheduled below on the very next call — cadence self-heals
              // back down to the normal throttle once runway is healthy.
              return;
            }
          }
        }
      }
      if (cullTimerRef.current !== null) return;
      cullTimerRef.current = window.setTimeout(() => {
        cullTimerRef.current = null;
        syncScaleDisplay();
        const key = cullKeyOf(
          txRef.current,
          tyRef.current,
          scaleRef.current,
          rectRef.current?.width ?? 0
        );
        if (key === lastCullKeyRef.current) return;
        lastCullKeyRef.current = key;
        // Sample AFTER the skip check: a skipped tick (sub-100px drag)
        // deliberately doesn't advance the velocity stamp either — the
        // lookahead extension for that little motion is ~0 anyway, and
        // skipping keeps the stamp's dt honest for the next real tick.
        sampleCullVelocity();
        recordCullRectParams();
        setViewVer((v) => v + 1);
      }, GESTURE_CULL_MS);
      return;
    }
    if (viewVerRafRef.current !== null) return;
    viewVerRafRef.current = requestAnimationFrame(() => {
      viewVerRafRef.current = null;
      syncScaleDisplay();
      // Not a gesture tick (e.g. a resize-driven bump) — no directional
      // lookahead applies, so keep the velocity baseline at zero.
      resetCullVelocity();
      const key = cullKeyOf(
        txRef.current,
        tyRef.current,
        scaleRef.current,
        rectRef.current?.width ?? 0
      );
      if (key === lastCullKeyRef.current) return;
      lastCullKeyRef.current = key;
      recordCullRectParams();
      setViewVer((v) => v + 1);
    });
  }, [
    syncScaleDisplay,
    sampleCullVelocity,
    resetCullVelocity,
    recordCullRectParams,
  ]);
  // Called when a gesture ends — clears the throttle and snaps the
  // cull to the final viewport in one render. No-op if no gesture
  // was active (e.g. a plain card/line click) so click-storms don't
  // each force an extra render.
  const endGestureCull = useCallback(() => {
    if (!gestureActiveRef.current) return;
    gestureActiveRef.current = false;
    if (cullTimerRef.current !== null) {
      clearTimeout(cullTimerRef.current);
      cullTimerRef.current = null;
    }
    // The gesture's last applyTransform() frame likely blitted a
    // headroom-scaled (deliberately not pixel-exact) edge snapshot
    // rather than paying for a fresh stroke every frame — see
    // TreeCanvas's edge-snapshot cache. Nothing else calls draw() once
    // the gesture stops, so without this the snapshot could stay scaled
    // on screen until the next interaction; `force: true` bypasses the
    // restroke rate limit so settle always gets one final crisp,
    // tightly-centred capture.
    //
    // If the skeleton underlay is still showing at this exact instant
    // (DOM-band gesture, canvas not `active`), this repaints one more
    // skeleton frame into the canvas's own backing store — harmless: the
    // settle-hide layout effect (below the writeTransform reassert)
    // hides the canvas in the SAME render this call's setViewVer
    // triggers, before the browser ever paints, so that frame is never
    // actually seen.
    treeCanvasRef.current?.draw({ force: true });
    syncScaleDisplay();
    // Unconditional, unlike scheduleViewBump's ticks: a gesture end must
    // always snap the cull to the exact final viewport, even if it's a
    // no-op relative to the last tick (e.g. a tap that didn't move
    // anything). Recording the key keeps the next scheduleViewBump call
    // from immediately re-bumping for the same view.
    lastCullKeyRef.current = cullKeyOf(
      txRef.current,
      tyRef.current,
      scaleRef.current,
      rectRef.current?.width ?? 0
    );
    // Void-rescue check. `layoutStateRef`/`rectRef` rather than the
    // `layoutState`/`visibleRect` this callback could otherwise close
    // over — both are declared below this one, and refs need no
    // dependency-array entry (the file already opts out of
    // react-hooks/refs) where a function identity would.
    const ls = layoutStateRef.current;
    const vpRect = rectRef.current;
    setIsVoid(
      ls && vpRect
        ? viewportIsEmpty(ls, vpRect, scaleRef.current, txRef.current, tyRef.current)
        : false
    );
    // Settle: the cull snaps back to the base rect. The unmounting
    // lookahead strip sits >= the base margin off-screen, so the churn
    // is invisible.
    resetCullVelocity();
    recordCullRectParams();
    setViewVer((v) => v + 1);
  }, [syncScaleDisplay, resetCullVelocity, recordCullRectParams]);

  // Pure DOM write — no React work, no scheduling. Safe to call from
  // a post-commit layout effect because it cannot cause another render.
  const writeTransform = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return;
    el.style.transform = `translate3d(${txRef.current}px, ${tyRef.current}px, 0) scale(${scaleRef.current})`;
  }, []);

  // Used by input/animation handlers: write the transform AND schedule
  // a viewport-version bump so culling re-derives. Distinct from
  // writeTransform because the post-commit re-apply (below) must NOT
  // bump viewVer — that bump would re-render → effect → bump → render…
  // an unconditional 60 Hz idle loop. See plan doc for the full trace.
  const applyTransform = useCallback(() => {
    writeTransform();
    treeCanvasRef.current?.draw();
    scheduleViewBump();
    // The void-rescue chip hides the instant anything moves — riding
    // along on the same setState-bails-out-if-unchanged contract as
    // `syncScaleDisplay` above, so this is a no-op write on every frame
    // of a gesture except its first. The settle check inside
    // `endGestureCull` is what decides whether it comes back.
    setIsVoid(false);
  }, [writeTransform, scheduleViewBump]);

  // Re-apply transform after every render (React resets inline style).
  // writeTransform is intentionally used here instead of applyTransform
  // so this effect cannot feed itself by scheduling a new viewVer.
  useLayoutEffect(() => {
    writeTransform();
  });

  // Settle-hide for the skeleton underlay. Unconditional (no deps array,
  // like the writeTransform reassert above) so it runs after EVERY
  // render, not just ones that touched underlay-related state — the
  // underlay can be showing when a completely unrelated render happens
  // to land mid-gesture, and this must still see it and leave it alone.
  //
  // Ordering guarantee this depends on: endGestureCull's sync setViewVer
  // triggers the render that mounts the final, settled card set; React
  // runs ALL of that render's layout effects — including this one —
  // before the next browser paint. So the underlay-hide and the newly-
  // settled cards land in the exact same frame: never a paint with the
  // underlay gone and the new cards not yet in (a flash of void), never
  // one with the cards already in and the underlay still lingering on
  // top... underneath them, technically, but still an unnecessary extra
  // frame of a stale skeleton. A rAF-based hide was rejected for exactly
  // this reason — no ordering guarantee against the commit that mounts
  // the cards.
  //
  // Chained gestures (pointerup → inertia, wheel-idle → spring) re-set
  // gestureActiveRef synchronously, before React renders again, so this
  // effect correctly leaves the underlay up across the handoff instead of
  // flickering it off and back on. `cancelAnimations` is also covered —
  // it funnels through endGestureCull.
  useLayoutEffect(() => {
    if (!gestureActiveRef.current) treeCanvasRef.current?.setUnderlay(false);
  });

  // `?perf=1` frame-time meter. A dedicated rAF loop rather than a hook
  // into applyTransform: applyTransform fires once per interaction
  // event (wheel/pointermove), not once per display frame, and the two
  // diverge under high-frequency trackpad input — this measures what
  // the compositor actually delivers. Same no-React-state contract as
  // writeTransform: an imperative DOM write on a throttled cadence, so
  // sampling every frame never triggers a re-render.
  const perfOverlayRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!perf) return;
    const samples: Array<{ t: number; dt: number }> = [];
    let last = performance.now();
    let lastPaint = 0;
    let raf = requestAnimationFrame(function tick(now) {
      samples.push({ t: now, dt: now - last });
      last = now;
      if (samples.length > 300) samples.shift();
      if (now - lastPaint >= 250) {
        lastPaint = now;
        const cutoff = now - 5000;
        let recent = 0;
        let misses = 0;
        const deltas: number[] = [];
        for (const s of samples) {
          deltas.push(s.dt);
          if (s.t >= cutoff) {
            recent++;
            if (s.dt > 17) misses++;
          }
        }
        deltas.sort((a, b) => a - b);
        const p95 =
          deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] ?? 0;
        const el = perfOverlayRef.current;
        if (el) {
          el.textContent = `p95 ${p95.toFixed(1)}ms · >17ms: ${misses}/${recent} (5s)`;
        }
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [perf]);

  // Cached viewport rect — wheel and pointer-move handlers fire dozens
  // of times per gesture and `getBoundingClientRect()` forces a layout
  // flush each call. A ResizeObserver-backed ref updates only when the
  // viewport size actually changes, so per-event reads cost ~zero. Also
  // bumps `viewVer` on resize so memoized cull-by-bbox sees the new
  // dimensions.
  const rectRef = useRef<DOMRect | null>(null);
  // The zoom floor, recomputed from the layout instead of hardcoded.
  // MIN_SCALE (0.05) is right for a tree that fits at 0.05; for a packed
  // 13k-person "iedereen" layout the honest fit is a few percent, and a
  // floor above it means the user physically cannot pinch out to the
  // view the fit button lands on. ×0.9 leaves a little room to zoom past
  // the fit so it doesn't feel like hitting a wall at exactly the
  // fitted scale.
  const minScaleRef = useRef(MIN_SCALE);
  // Mirrors `layoutState`, which is declared further down: this has to
  // live next to the ResizeObserver that calls it, and a resize must see
  // the current layout without re-subscribing the observer per layout.
  const layoutStateRef = useRef<LayoutState | null>(null);
  const recomputeMinScale = useCallback(() => {
    const vp = viewportRef.current;
    const ls = layoutStateRef.current;
    if (!vp || !ls) {
      minScaleRef.current = MIN_SCALE;
      return;
    }
    const { ideal } = measureFit(vp.getBoundingClientRect(), ls);
    minScaleRef.current = Math.min(
      MIN_SCALE,
      Math.max(ABS_MIN_SCALE, ideal * 0.9)
    );
  }, []);
  // The ResizeObserver setup effect that used to live here needs
  // `layoutState` (declared further down) in its dependency array — see
  // the comment where it now sits, right before the wheel-listener
  // effect it shares its fix pattern with.

  // The visible region of the CANVAS coordinate space, plus its (possibly
  // motion-biased) centre. Shared by the card cull and the edge cull so
  // the two can never disagree about what is on screen. Reads refs rather
  // than state because the transform lives outside React's render cycle;
  // callers re-invoke it whenever `viewVer` bumps. `cullVelRef` extends
  // the leading edge during a gesture (see viewport-cull.ts) — zero at
  // rest, so the idle rect is unchanged.
  const visibleRect = useCallback(() => {
    const vpRect = rectRef.current;
    if (!vpRect) {
      // Before the first measurement everything is a candidate, and the
      // "centre" is meaningless — return the origin so the cap's sort is
      // at least deterministic.
      return {
        minX: -Infinity,
        maxX: Infinity,
        minY: -Infinity,
        maxY: Infinity,
        centerX: 0,
        centerY: 0,
      };
    }
    return cullRect(
      vpRect.width,
      vpRect.height,
      scaleRef.current,
      txRef.current,
      tyRef.current,
      cullVelRef.current.vx,
      cullVelRef.current.vy
    );
  }, []);

  // IDB-first data load: read the cached payload immediately so the
  // tree paints from cache without waiting for the network, then fire
  // a `?since=<version>` revalidation. The endpoint returns 204 when
  // the cached version is still fresh, or `{ payload, version }` when
  // the server has newer data — in which case we swap it in and
  // re-cache. Mirrors the framework viewer's loader so V6 gets the
  // same warm-load feel.
  useEffect(() => {
    let cancelled = false;
    const controller=new AbortController();
    if(loadedVisibility.current!==showHidden){loadedVisibility.current=showHidden;hasContent.current=false;setBase(null);}
    (async () => {
      // Share mode has no session and no member-scoped cache to read —
      // a bare-treeId IDB key would otherwise collide with a member's
      // own cached copy of the same tree on a shared device. Every load
      // is a fresh fetch of the already-restricted payload.
      const cached =
        share || showHidden || reloadKey > 0
          ? null
          : await loadTreePayload(treeId);
      if (cancelled) return;
      let sinceVersion = "";
      if (cached) {
        const it0 = performance.now();
        const indexes = buildIndexes(cached.payload);
        const it1 = performance.now();
        setBase({
          payload: cached.payload,
          indexes,
          fetchMs: 0,
          indexMs: it1 - it0,
        });
        sinceVersion = cached.version;
        if(cached.version && Date.now()-cached.savedAt<30_000)return;
      }
      try {
        setRefreshing(true);setRefreshFailed(false);setError(null);
        const t0 = performance.now();
        let res: Response;
        if (share) {
          res = await fetch(`/api/share/${share.code}/payload?since=`, {
            cache: "no-store",
            signal:controller.signal,
            priority: "high",
          } as RequestInit);
        } else {
          const qs = new URLSearchParams();
          qs.set("since", sinceVersion);
          if (showHidden) qs.set("includeHidden", "1");
          res = await fetch(
            `/api/trees/${treeId}/payload?${qs.toString()}`,
            // priority: "high" races the payload against the worker chunk
            // on the network — without it the browser scheduler can park
            // the payload behind other low-priority fetches.
            { cache: "no-store", signal:controller.signal, priority: "high" } as RequestInit
          );
        }
        if (cancelled) return;
        if (res.status === 204) {if(cached)void saveTreePayload(treeId,cached.payload,cached.version);return;}
        if (!res.ok) {
          if(res.status===401 || res.status===403){setBase(null);void deleteTreePayload(treeId);if(!share)window.dispatchEvent(new CustomEvent('familytree-access-denied',{detail:{treeId}}));setError(`payload fetch ${res.status}`);return;}
          if (!cached && !hasContent.current) setError(`payload fetch ${res.status}`); else setRefreshFailed(true);
          return;
        }
        const body = (await res.json()) as {
          payload: TreePayload;
          version?: string;
        };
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
        // Only cache the non-hidden, non-share view — IDB is shared
        // across viewers for this tree and shouldn't carry hidden-bearing
        // rows a regular user can't see, or a branch-restricted copy that
        // would collide with a member's full-tree cache.
        if (body.version && !showHidden && !share)
          saveTreePayload(treeId, body.payload, body.version);
      } catch (e) {
        if (!cancelled){if(!cached && !hasContent.current)setError((e as Error).message);else setRefreshFailed(true);}
      } finally {if(!cancelled)setRefreshing(false);}
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [treeId, showHidden, reloadKey, share]);

  // Vondsten badge counts — one small fetch, once per tree, member-only.
  // canEdit && !share is the same gate onOpenRecords already uses below:
  // a share-link visitor has no session to fetch with, and a viewer has
  // nothing to review even if they could see the count.
  useEffect(() => {
    if (!canEdit || share) return;
    let cancelled = false;
    const abort = new AbortController();
    const load = () => fetch(`/api/trees/${treeId}/hints?view=counts`, { cache: "no-store", signal: abort.signal })
      .then((res) => res.json())
      .then((body: { ok?: boolean; counts?: Record<string, number> }) => {
        if (cancelled || !body.ok) return;
        setHintCounts(new Map(Object.entries(body.counts ?? {})));
      })
      .catch(() => {
        /* A missing badge is not worth an error banner. */
      });
    const ready = () => !!document.querySelector('[data-node="true"] button');
    const observer = new MutationObserver(() => { if (ready()) { observer.disconnect(); void load(); } });
    if (ready()) void load(); else observer.observe(document.body, { childList: true, subtree: true });
    return () => { cancelled = true; abort.abort(); observer.disconnect(); };
  }, [treeId, canEdit, share, hintsRefreshKey]);

  // Optimistic patch callbacks for the drawer. Mutations apply locally
  // first (instant UI) and write to IndexedDB on a 150ms debounce so the
  // edit survives reload while the canonical server round-trip is in
  // flight. Each callback rebuilds `indexes` inside the same setState
  // because BaseState wraps payload+indexes together — the worker auto-
  // re-seeds on the resulting `base` change (see effect below) so the
  // next layout sees the fresh graph.
  const patchPerson = useCallback(
    (updated: TreePerson) => {
      setBase((prev) => {
        if (!prev) return prev;
        const nextPayload: TreePayload = {
          ...prev.payload,
          persons: prev.payload.persons.map((p) =>
            p.id === updated.id ? updated : p
          ),
        };
        if (!share && !showHidden) schedulePayloadWrite(treeId, nextPayload);
        return {
          ...prev,
          payload: nextPayload,
          indexes: buildIndexes(nextPayload),
        };
      });
    },
    [treeId, share, showHidden]
  );

  const patchRelations = useCallback(
    (add: TreeRelation[], remove: TreeRelation[]) => {
      setBase((prev) => {
        if (!prev) return prev;
        // Identity is (p1, p2, kind); marriage metadata is associated
        // data and shouldn't factor into removal matching.
        const relKey = (r: TreeRelation) => `${r[0]},${r[1]},${r[2]}`;
        const removeSet = new Set(remove.map(relKey));
        const nextPayload: TreePayload = {
          ...prev.payload,
          relations: [
            ...prev.payload.relations.filter((r) => !removeSet.has(relKey(r))),
            ...add,
          ],
        };
        if (!share && !showHidden) schedulePayloadWrite(treeId, nextPayload);
        return {
          ...prev,
          payload: nextPayload,
          indexes: buildIndexes(nextPayload),
        };
      });
    },
    [treeId, share, showHidden]
  );

  // A person created in the drawer isn't in `base` — the payload was
  // fetched before they existed, and a focus change is a pushState, so
  // nothing here refetches. Without this patch the add looks like it
  // failed and the editor does it again. See lib/tree/created-person.ts.
  const addCreatedPerson = useCallback(
    (person: TreePerson, relations: TreeRelation[]) => {
      setBase((prev) => {
        if (!prev) return prev;
        const nextPayload = withCreatedPerson(prev.payload, person, relations);
        if (nextPayload === prev.payload) return prev;
        if (!share && !showHidden) schedulePayloadWrite(treeId, nextPayload);
        return {
          ...prev,
          payload: nextPayload,
          indexes: buildIndexes(nextPayload),
        };
      });
    },
    [treeId, share, showHidden]
  );

  // V6 has no "show hidden" toggle, so a successful bulk-hide always
  // strips the persons (and their edges) from the local payload —
  // matching what the server would now return on a re-fetch.
  const onBulkHide = useCallback(
    (personIds: string[]) => {
      if (personIds.length === 0) return;
      const idSet = new Set(personIds);
      setBase((prev) => {
        if (!prev) return prev;
        const nextPayload: TreePayload = {
          ...prev.payload,
          persons: prev.payload.persons.filter((p) => !idSet.has(p.id)),
          relations: prev.payload.relations.filter(
            ([p1, p2]) => !idSet.has(p1) && !idSet.has(p2)
          ),
        };
        if (!share && !showHidden) schedulePayloadWrite(treeId, nextPayload);
        return {
          ...prev,
          payload: nextPayload,
          indexes: buildIndexes(nextPayload),
        };
      });
    },
    [treeId, share, showHidden]
  );

  // Relations summary for the drawer. Maps id arrays through personById
  // (filtering out any stale ids the indexes might still hold during a
  // mid-mutation render).
  const drawerRelations = useMemo(() => {
    const empty = { parents: [], partners: [], children: [] };
    if (!base) return empty;
    const map = (ids: string[] | undefined) =>
      (ids ?? [])
        .map((id) => base.indexes.personById.get(id))
        .filter((p): p is TreePerson => Boolean(p));
    return {
      parents: map(base.indexes.parentsOf.get(selectedPersonId)),
      partners: map(base.indexes.partnersOf.get(selectedPersonId)),
      children: map(base.indexes.childrenOf.get(selectedPersonId)),
    };
  }, [base, selectedPersonId]);

  // Hoisted out of the memo body: useT() hands back a fresh closure every
  // render, so depending on `t` itself would recompute the search on every
  // render. The resolved string is stable per locale.
  const unnamedLabel = t("unnamed");
  // Ranked, typo-tolerant, year-aware — see lib/search. The old rule here
  // was `nameLower.includes(query)` capped at the first twenty rows in
  // payload order, which meant the answer to "Janszen" was nothing at
  // all, the answer to "1890" was nothing at all, and the answer to "Jan"
  // was whichever twenty Jans happened to have the lowest source ids.
  const searchResults = useMemo(() => {
    if (!base) return [];
    return searchPersons(base.payload.persons, queryDeferred, {
      limit: SEARCH_RESULT_LIMIT,
    }).map((hit) => {
      const years: string[] = [];
      const { birth, death } = hit.person;
      if (birth && typeof birth === "string") years.push(birth.slice(0, 4));
      if (death && typeof death === "string") years.push(death.slice(0, 4));
      return {
        id: hit.person.id,
        name: hit.person.name || unnamedLabel,
        sub: years.join("–"),
        // Only shown when the spelling differed, so a user who typed
        // "Janszen" can see at a glance that the row says "Jansen" for a
        // reason rather than wondering whether the search is broken.
        via: hit.fuzzy ? hit.matchedText : null,
      };
    });
  }, [base, queryDeferred, unnamedLabel]);

  // Keyboard navigation over the result list. Reset whenever the query
  // changes: the row that was highlighted a keystroke ago is not the row
  // sitting at that index now, and "type, arrow down, Enter" landing on
  // a stale person is the kind of misnavigation that costs a user their
  // place in a 13,000-person tree.
  //
  // Adjusted during render rather than in an effect. React re-runs this
  // component immediately with the new state and before anything paints,
  // so the highlight never flashes on the wrong row — where an effect
  // would render the stale index once, then correct it.
  const [activeResult, setActiveResult] = useState(0);
  const [resultsFor, setResultsFor] = useState(queryDeferred);
  if (resultsFor !== queryDeferred) {
    setResultsFor(queryDeferred);
    setActiveResult(0);
  }
  // Suppressed after a pick so the dropdown does not immediately reopen
  // over the canvas the user just navigated to.
  const [searchOpen, setSearchOpen] = useState(false);
  const resultsVisible = searchOpen && searchResults.length > 0;

  const pickResult = useCallback(
    (personId: string) => {
      setQuery("");
      setSearchOpen(false);
      setActiveResult(0);
      navigateToFocus(personId);
    },
    [navigateToFocus]
  );

  const onSearchKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        return;
      }
      if (!resultsVisible) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveResult((i) => (i + 1) % searchResults.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveResult(
          (i) => (i - 1 + searchResults.length) % searchResults.length
        );
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = searchResults[activeResult] ?? searchResults[0];
        if (chosen) pickResult(chosen.id);
      }
    },
    [resultsVisible, searchResults, activeResult, pickResult]
  );

  const counts = useMemo(() => {
    if (!base) return null;
    const everyone = base.indexes.personById.size;
    if (currentFocusId === null || !base.indexes.personById.has(currentFocusId)) {
      return {
        everyone,
        extended: everyone,
        strictLineage: everyone,
        branch: everyone,
      };
    }
    const extended = computeRelatedSet(base.indexes, currentFocusId, "extended").size;
    const strictLineage = computeRelatedSet(
      base.indexes,
      currentFocusId,
      "strict-lineage"
    ).size;
    // Unlike the other two, this one moves with a slider — the deferred
    // value, so dragging doesn't re-walk the tree on every tick.
    const branch = computeRelatedSet(base.indexes, currentFocusId, "branch", {
      gensDown: gensDownDeferred,
    }).size;
    return { everyone, extended, strictLineage, branch };
  }, [base, currentFocusId, gensDownDeferred]);

  // Layout computation runs entirely in a Web Worker so the main thread
  // stays interactive during the 100–200ms `computePedigreeLayoutV3`
  // call. Request IDs discard stale responses from rapid focus clicks.
  // Falls back to a main-thread compute when the worker can't boot
  // (very old browser).
  const [layoutState, setLayoutState] = useState<LayoutState | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const requestStartRef = useRef<Map<number, { startedAt:number; identity:string }>>(new Map());

  useEffect(() => {
    if (typeof window === "undefined") return;
    let w: Worker;
    try {
      w = new Worker(
        new URL("../../lib/tree/layout.worker.ts", import.meta.url),
        { type: "module" }
      );
    } catch {
      // Worker unavailable — main-thread fallback effect below picks up.
      return;
    }
    workerRef.current = w;
    w.addEventListener("message", (ev: MessageEvent<LayoutWorkerOut>) => {
      if (ev.data.type !== "layout-v3") return;
      if (ev.data.id !== reqIdRef.current) return;
      const request = requestStartRef.current.get(ev.data.id);
      requestStartRef.current.delete(ev.data.id);
      if (!request) return;
      const layoutMs =
        performance.now() - request.startedAt;
      const layout = ev.data.layout;
      const grid = ev.data.grid;
      setLayoutState({
        identity: request.identity,
        layout,
        grid,
        layoutMs,
        canvasW: Math.round(layout.bbox.w + SLOT.SLOT_W * 2),
        canvasH: Math.round(layout.bbox.h + SLOT.ROW_H * 2),
      });
    });
    return () => {
      w.terminate();
      workerRef.current = null;
    };
  }, []);

  // Seed the worker with the payload whenever it changes (first load,
  // mutations, revalidation results).
  useEffect(() => {
    if (!base) return;
    workerRef.current?.postMessage({ type: "init", payload: base.payload });
  }, [base]);

  // Kick a compute whenever inputs change. The previous response (if
  // any) is implicitly invalidated by reqIdRef incrementing — the
  // listener drops mismatched ids.
  useEffect(() => {
    if (!base) return;
    if (currentFocusId === null) return;
    const w = workerRef.current;
    if (!w) return;
    const id = ++reqIdRef.current;
    // Drop any start-times for older, now-superseded requests so the
    // Map can't grow unbounded under rapid focus changes. The worker
    // listener already discards mismatched ids, so any older entries
    // are by definition orphaned.
    if (requestStartRef.current.size > 0) {
      for (const k of requestStartRef.current.keys()) {
        if (k < id) requestStartRef.current.delete(k);
      }
    }
    requestStartRef.current.set(id, { startedAt:performance.now(), identity:layoutIdentity });
    w.postMessage({
      type: "compute-v3",
      id,
      focusedId: currentFocusId,
      mode,
      gensUp: gensUpDeferred,
      gensDown: gensDownDeferred,
      placement,
      packing,
    });
  }, [
    base,
    currentFocusId,
    mode,
    gensUpDeferred,
    gensDownDeferred,
    placement,
    packing,
    layoutIdentity,
  ]);

  // Main-thread fallback when the worker isn't available. Runs the
  // exact same compute as the worker, just on the main thread. Wrapped
  // in an async IIFE so the setState lands after a microtask — the
  // project's `react-hooks/set-state-in-effect` rule forbids
  // synchronous setState in an effect body, and pushing the work
  // through `await Promise.resolve()` satisfies it without changing
  // semantics for the user.
  useEffect(() => {
    if (!base) return;
    if (currentFocusId === null) return;
    if (workerRef.current) return;
    let cancelled = false;
    (async () => {
      const t0 = performance.now();
      const layout = computePedigreeLayout(base.indexes, {
        focusedId: currentFocusId,
        mode,
        gensUp: gensUpDeferred,
        gensDown: gensDownDeferred,
        placement,
        packing,
      });
      await Promise.resolve();
      if (cancelled) return;
      const t1 = performance.now();
      const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
      const grid = buildGridIndex(
        layout.nodes,
        SLOT.CARD_W,
        SLOT.CARD_H,
        slotPad,
        layout.bbox.w,
        layout.bbox.h,
      );
      setLayoutState({
        identity: layoutIdentity,
        layout,
        grid,
        layoutMs: t1 - t0,
        canvasW: Math.round(layout.bbox.w + SLOT.SLOT_W * 2),
        canvasH: Math.round(layout.bbox.h + SLOT.ROW_H * 2),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    base,
    currentFocusId,
    mode,
    gensUpDeferred,
    gensDownDeferred,
    placement,
    packing,
    layoutIdentity,
  ]);

  // ── pan/zoom helpers (premium feel: rubber-band, inertia, tweens) ─
  // All ported from FamilyTreeViewer.tsx so V6 matches the framework
  // tree's gesture quality.

  // Cancel any tween or inertia rAF, plus pending wheel-idle timer.
  // Called from every user input that should "interrupt" — pointerdown,
  // wheel, button-zoom — so animations never fight the user.
  const cancelAnimations = useCallback(() => {
    const killedAnimation = rafRef.current != null;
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
    // Tweens and inertia mark the gesture active so their 60 Hz
    // applyTransform calls throttle to the 6 Hz cull instead of forcing
    // a full re-render per frame. Killing such an animation mid-flight
    // means nobody else will ever clear that flag, so clear it here (and
    // snap the cull to the final viewport). No-op when we didn't cancel
    // anything — endGestureCull self-guards on the flag anyway, but the
    // explicit check documents that this is animation cleanup, not
    // pointer-gesture cleanup.
    if (killedAnimation) endGestureCull();
  }, [endGestureCull]);

  // Apply a zoom factor around a specific cursor anchor. Rubber-bands
  // past MIN_SCALE/MAX_SCALE — past the wall, each subsequent factor
  // applies less zoom (tanh resistance). On gesture end we spring back.
  const zoomAt = useCallback(
    (factor: number, pointX: number, pointY: number) => {
      const prev = scaleRef.current;
      const minScale = minScaleRef.current;
      let next = prev * factor;
      if (next > MAX_SCALE) {
        const over = next / MAX_SCALE - 1;
        next = MAX_SCALE * (1 + Math.tanh(over * 4) * 0.2);
      } else if (next < minScale) {
        const under = minScale / next - 1;
        next = minScale / (1 + Math.tanh(under * 4) * 0.2);
      }
      if (next === prev) return;
      const r = next / prev;
      txRef.current = pointX - (pointX - txRef.current) * r;
      tyRef.current = pointY - (pointY - tyRef.current) * r;
      scaleRef.current = next;
      applyTransform();
    },
    [applyTransform]
  );

  // Tween viewport to a target state. Cancels any in-flight animation
  // first so this is safe to call from any user-input path.
  const animateTo = useCallback(
    (
      targetScale: number,
      targetTx: number,
      targetTy: number,
      duration = TWEEN_MS
    ) => {
      cancelAnimations();
      const start = {
        s: scaleRef.current,
        x: txRef.current,
        y: tyRef.current,
      };
      const t0 = performance.now();
      // Throttle culling for the duration of the tween. Set AFTER
      // cancelAnimations() above, which clears the flag. Without this a
      // 220 ms tween forces ~13 full React re-renders (every mounted
      // card, every edge path) on top of the composited transform.
      // beginGestureCull() also resets the velocity baseline, so the
      // leading-edge lookahead measures the tween's own motion instead of
      // whatever the previous gesture left behind.
      beginGestureCull();
      // A tween is a deliberate, often large jump (focus-jump, fit,
      // void-rescue) — always worth covering with the skeleton underlay,
      // unlike a click.
      showGestureUnderlay();
      const step = () => {
        const t = Math.min(1, (performance.now() - t0) / duration);
        const e = easeOutCubic(t);
        scaleRef.current = start.s + (targetScale - start.s) * e;
        txRef.current = start.x + (targetTx - start.x) * e;
        tyRef.current = start.y + (targetTy - start.y) * e;
        applyTransform();
        if (t < 1) rafRef.current = requestAnimationFrame(step);
        else {
          rafRef.current = null;
          endGestureCull();
        }
      };
      rafRef.current = requestAnimationFrame(step);
    },
    [
      cancelAnimations,
      applyTransform,
      endGestureCull,
      beginGestureCull,
      showGestureUnderlay,
    ]
  );

  // Void-rescue chip's action. Linear scan of every node for the one
  // nearest the viewport centre — 13k nodes is close to 1 ms, and this
  // only runs on a click, never on a frame path. Scale is clamped up to
  // at least FAR_SCALE so the rescue can't land the user in dot-speck
  // territory (indistinguishable from the void they just left) when the
  // void was encountered deep in canvas mode; a scale already above
  // that is left untouched, so the rescue pans without an unasked-for
  // zoom change whenever the void was just an empty patch at a normal
  // reading zoom.
  const rescueToNearestPerson = useCallback(() => {
    const vp = viewportRef.current;
    const ls = layoutStateRef.current;
    if (!vp || !ls) return;
    const rect = vp.getBoundingClientRect();
    const s = scaleRef.current;
    if (!(s > 0)) return;
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    const centerCanvasX = (rect.width / 2 - txRef.current) / s;
    const centerCanvasY = (rect.height / 2 - tyRef.current) / s;
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const [id, n] of ls.layout.nodes) {
      const ccx = n.x + slotPad + SLOT.CARD_W / 2;
      const ccy = n.y + SLOT.CARD_H / 2;
      const dx = ccx - centerCanvasX;
      const dy = ccy - centerCanvasY;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId) return;
    const node = ls.layout.nodes.get(bestId)!;
    const targetScale = Math.max(s, FAR_SCALE);
    const cx = node.x + slotPad + SLOT.CARD_W / 2;
    const cy = node.y + SLOT.CARD_H / 2;
    // Dismiss immediately rather than waiting for the tween to settle —
    // a click is a deliberate dismissal, and `endGestureCull` re-checks
    // at settle regardless (belt and suspenders, not load-bearing here).
    setIsVoid(false);
    animateTo(
      targetScale,
      rect.width / 2 - cx * targetScale,
      rect.height / 2 - cy * targetScale
    );
  }, [animateTo]);

  // If the rubber-band pushed scale outside [MIN, MAX], spring back to
  // the nearest limit while preserving the cursor anchor. Returns
  // whether we sprang (so the wheel-idle handler doesn't double-up
  // with inertia).
  const springScaleIntoBounds = useCallback(() => {
    const s = scaleRef.current;
    const minScale = minScaleRef.current;
    if (s >= minScale && s <= MAX_SCALE) return false;
    const target = Math.max(minScale, Math.min(MAX_SCALE, s));
    const vp = viewportRef.current;
    let px = 0;
    let py = 0;
    if (vp) {
      const rect = vp.getBoundingClientRect();
      const c = cursorRef.current;
      px = c && c.x >= 0 && c.x <= rect.width ? c.x : rect.width / 2;
      py = c && c.y >= 0 && c.y <= rect.height ? c.y : rect.height / 2;
    }
    const r = target / s;
    animateTo(
      target,
      px - (px - txRef.current) * r,
      py - (py - tyRef.current) * r,
      180
    );
    return true;
  }, [animateTo]);

  // Drive inertia from a release velocity. Decays exponentially, stops
  // when slower than INERTIA_STOP, cancels on any user input.
  const startInertia = useCallback((vx: number, vy: number) => {
    if (Math.hypot(vx, vy) < INERTIA_STOP) return;
    // Call beginGestureCull() AFTER the guard above, never before.
    // Callers run endGestureCull() first (onPointerUp:~1479, the
    // wheel-idle timer) and then call us; on the early return there is no
    // animation and nothing left to clear the flag, so setting it above
    // would latch culling at the 160 ms gesture throttle for the rest of
    // the session. It also resets the velocity baseline to the release
    // velocity's own start, not a stamp from whatever preceded the fling.
    beginGestureCull();
    // A fling already passed the onPointerMove drag threshold (that's how
    // it got a release velocity), so it's always a real gesture — show
    // the underlay for the whole coast, not just the drag that preceded
    // it.
    showGestureUnderlay();
    const step = () => {
      vx *= INERTIA_DECAY;
      vy *= INERTIA_DECAY;
      if (Math.hypot(vx, vy) < INERTIA_STOP) {
        rafRef.current = null;
        endGestureCull();
        return;
      }
      txRef.current += vx;
      tyRef.current += vy;
      applyTransform();
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [applyTransform, endGestureCull, beginGestureCull, showGestureUnderlay]);

  // Tweened fit — first call after mount is instant (skip-tween) so the
  // user doesn't see the canvas zoom in from origin on page load.
  const firstFitRef = useRef(true);
  const fitToScreen = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !layoutState) return;
    const rect = vp.getBoundingClientRect();
    const m = measureFit(rect, layoutState);
    const { slotPad, contentW, contentH, ideal } = m;

    // Centre of the region we want on screen, in canvas coordinates.
    let s: number;
    let cx: number;
    let cy: number;
    if (ideal >= ABS_MIN_SCALE) {
      // The honest fit. Since shelf packing landed, "iedereen" on a
      // 13k-person tree is roughly screen-shaped rather than a 2.3
      // million px ribbon, so this branch now handles the case that used
      // to fall through — and "Passend maken" really does show everyone.
      s = Math.min(FIT_MAX_SCALE, ideal);
      cx = slotPad + contentW / 2;
      cy = contentH / 2;
    } else {
      // Safety net for a layout so extreme that even ABS_MIN_SCALE
      // cannot contain it. Centring the canvas here would park the
      // viewport on an arbitrary middle slice — a band of specks with
      // nothing above or below it — so fit the height instead and centre
      // horizontally on the person the user is actually looking at, so
      // the button always lands somewhere meaningful.
      s = Math.max(ABS_MIN_SCALE, Math.min(FIT_MAX_SCALE, m.availH / contentH));
      const node = layoutState.layout.nodes.get(currentFocusId);
      cx = node ? node.x + slotPad + SLOT.CARD_W / 2 : slotPad + contentW / 2;
      cy = contentH / 2;
    }
    const tx = rect.width / 2 - cx * s;
    const ty = rect.height / 2 - cy * s;
    if (firstFitRef.current) {
      firstFitRef.current = false;
      cancelAnimations();
      scaleRef.current = s;
      txRef.current = tx;
      tyRef.current = ty;
      applyTransform();
    } else {
      animateTo(s, tx, ty);
    }
  }, [layoutState, currentFocusId, applyTransform, animateTo, cancelAnimations]);

  // Re-center on the focused person at the current scale. Used after a
  // layout change (mode toggle, gens slider) where the focal's
  // coordinates shift due to bbox normalization in pedigree-v3 but the
  // user's chosen zoom level is meaningful and shouldn't be thrown away
  // — fitToScreen would override it.
  const centerOnFocus = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !layoutState) return;
    const node = layoutState.layout.nodes.get(currentFocusId);
    if (!node) {
      fitToScreen();
      return;
    }
    const rect = vp.getBoundingClientRect();
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    const cx = node.x + slotPad + SLOT.CARD_W / 2;
    const cy = node.y + SLOT.CARD_H / 2;
    const s = scaleRef.current;
    animateTo(s, rect.width / 2 - cx * s, rect.height / 2 - cy * s);
  }, [layoutState, currentFocusId, animateTo, fitToScreen]);

  const lastFittedDimsRef = useRef<{ w: number; h: number; key:string|null; x?:number; y?:number } | null>(null);
  // Publish the layout to the zoom-floor calculation and recompute it
  // before anything can zoom against a floor derived from the previous
  // layout's bbox.
  useLayoutEffect(() => {
    layoutStateRef.current = layoutState;
    recomputeMinScale();
  }, [layoutState, recomputeMinScale]);

  useEffect(() => {
    // A focus/filter change keeps the previous canvas visible while its
    // worker runs. Never fit the new focal against that previous layout:
    // its coordinates and an in-flight centering tween belong to another view.
    if (!layoutState || layoutState.identity !== viewportIdentity) return;
    const last = lastFittedDimsRef.current;
    const focal = layoutState.layout.nodes.get(currentFocusId);
    if (
      last && last.key === viewportKey && last.x === focal?.x && last.y === focal?.y &&
      last.w === layoutState.canvasW &&
      last.h === layoutState.canvasH
    ) {
      return;
    }
    const isFirst = last === null;
    lastFittedDimsRef.current = {
      w: layoutState.canvasW,
      h: layoutState.canvasH, key:viewportKey, x:focal?.x, y:focal?.y,
    };
    if (last && last.key === viewportKey && focal && last.x != null && last.y != null) {
      // A data refresh may shift layout coordinates. Keep the focal's screen
      // position (and the user's pan/zoom) instead of snapping back to centre.
      cancelAnimations();
      txRef.current += (last.x - focal.x) * scaleRef.current;
      tyRef.current += (last.y - focal.y) * scaleRef.current;
      applyTransform();
      return;
    }
    const saved = isFirst ? viewportMemory.read() : undefined;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (saved && rect && saved.canvasW === layoutState.canvasW && saved.canvasH === layoutState.canvasH &&
        Math.abs(saved.width - rect.width) < 2 && Math.abs(saved.height - rect.height) < 2 &&
        Number.isFinite(saved.s) && saved.s > 0 && Number.isFinite(saved.tx) && Number.isFinite(saved.ty)) {
      scaleRef.current = saved.s; txRef.current = saved.tx; tyRef.current = saved.ty;
      if (base?.indexes.personById.has(saved.selectedId)) setInspectedPersonId(saved.selectedId);
      setDrawerOpen(saved.drawerOpen); setPeekOpen(saved.peekOpen);
      syncScaleDisplay(); applyTransform();
    } else if (isFirst) fitToScreen();
    else centerOnFocus();
  }, [layoutState, currentFocusId, fitToScreen, centerOnFocus, viewportMemory, viewportKey, viewportIdentity, base, syncScaleDisplay, applyTransform, cancelAnimations]);

  // Store only view metadata, outside the animation loop. The slot's generation
  // guard prevents cleanup after logout from resurrecting cleared session data.
  const viewportDetailsRef = useRef({ selectedId:selectedPersonId, drawerOpen, peekOpen });
  useLayoutEffect(() => { viewportDetailsRef.current = { selectedId:selectedPersonId, drawerOpen, peekOpen }; });
  useLayoutEffect(() => () => {
    const layout = layoutStateRef.current;
    const rect = rectRef.current;
    if (!layout || layout.identity !== viewportIdentity || !rect || !lastFittedDimsRef.current) return;
    viewportMemory.write({ ...readView(), canvasW:layout.canvasW, canvasH:layout.canvasH,
      width:rect.width, height:rect.height, ...viewportDetailsRef.current });
  }, [viewportMemory, viewportIdentity, readView]);

  // Sizes `rectRef`/`minScaleRef` from the real viewport element and
  // keeps them in sync via ResizeObserver.
  //
  // CRITICAL: depend on `layoutState` (and not just the stable
  // callbacks) so this effect re-runs after the viewport finally mounts
  // — the same fix, for the same reason, as the wheel-listener effect
  // right below. On first render the component early-returns "Loading…"
  // because base + layoutState aren't ready yet — `viewportRef.current`
  // is `null`, the effect's `if (!vp) return` short-circuits, and with
  // only-stable deps the effect never re-fires. `rectRef` would then
  // stay `null` forever: `visibleRect()` falls back to ±Infinity
  // bounds, `cardsView`'s cull stops filtering by viewport at all, and
  // once candidates exceed HARD_MOUNT_CAP the centre-priority sort
  // races distance-from-canvas-ORIGIN instead of
  // distance-from-wherever-the-user-actually-panned — mounting up to
  // 1200 cards nearest (0,0) regardless of the live view. On a tree
  // small enough to stay under the cap this is silently wasteful (every
  // card mounts, CSS still clips the ones actually off-screen) and easy
  // to miss; past the cap — exactly Julian's 13k "everyone" tree — it
  // mounts the wrong 1200 people outright, which reads precisely like
  // "cards gone" the moment the pan/zoom target isn't near origin.
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    rectRef.current = vp.getBoundingClientRect();
    recomputeMinScale();
    const ro = new ResizeObserver(() => {
      rectRef.current = vp.getBoundingClientRect();
      recomputeMinScale();
      scheduleViewBump();
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [scheduleViewBump, recomputeMinScale, layoutState]);

  // Wheel handler: classify input, pinch/zoom or trackpad-pan, track
  // pan velocity, fire spring-back + pan-inertia after WHEEL_IDLE_MS
  // of silence.
  //
  // CRITICAL: depend on `layoutState` (and not just the stable
  // callbacks) so this effect re-runs after the viewport finally
  // mounts. On first render the component early-returns "Loading…"
  // because base + layoutState aren't ready yet — `viewportRef.current`
  // is `null`, the effect's `if (!vp) return` short-circuits, and with
  // only-stable deps the effect never re-fires. The wheel listener
  // would be permanently unattached, which is exactly what we hit
  // ("zoom doesn't work" on the deployed build).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const scheduleWheelIdle = () => {
      if (wheelIdleRef.current != null) clearTimeout(wheelIdleRef.current);
      wheelIdleRef.current = window.setTimeout(() => {
        wheelIdleRef.current = null;
        // Wheel gesture is over → close the cull-throttle window and
        // do a final viewport refresh.
        endGestureCull();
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
      // Each wheel tick keeps the gesture active; the idle timer above
      // is what eventually clears it.
      beginGestureCull();
      // A wheel/trackpad event is always a real pan or zoom, never a
      // click — safe (and cheap, via setUnderlay's idempotent early
      // return) to call on every tick rather than gating it like the
      // pointer path has to.
      showGestureUnderlay();
      // Any wheel kills in-flight tween/inertia so the user never
      // fights the animation.
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const rect = rectRef.current ?? vp.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      cursorRef.current = { x: cx, y: cy };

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
        const k = 0.01;
        const raw = Math.exp(-dy * k);
        // 1.5× cap so a single big event is still gentle.
        const f = Math.max(1 / 1.5, Math.min(1.5, raw));
        zoomAt(f, cx, cy);
        scheduleWheelIdle();
      } else if (isTwoFingerPan) {
        txRef.current -= dx;
        tyRef.current -= dy;
        applyTransform();
        // Exponential smoothing so a stray micro-event doesn't wreck
        // the flick velocity.
        const v = wheelPanVelRef.current;
        v.vx = v.vx * 0.5 + -dx * 0.5;
        v.vy = v.vy * 0.5 + -dy * 0.5;
        scheduleWheelIdle();
      } else {
        const k = 0.003;
        const raw = Math.exp(-dy * k);
        const f = Math.max(1 / 1.5, Math.min(1.5, raw));
        zoomAt(f, cx, cy);
        scheduleWheelIdle();
      }
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [
    zoomAt,
    applyTransform,
    springScaleIntoBounds,
    startInertia,
    endGestureCull,
    beginGestureCull,
    showGestureUnderlay,
    layoutState,
  ]);

  // Stop trackpad pinch from zooming the BROWSER while the tree page is
  // open. The viewport's own wheel handler already prevents it over the
  // canvas, but a pinch that starts over the header, the toolbar, the
  // details drawer or the AI panel reaches the document and Chrome/Edge
  // treat it as page zoom: the whole app scales, the fixed layout
  // reflows, and the header appears to vanish. That is the second half
  // of the "header goes away" report, and it happens most on exactly the
  // gesture the user is making — zooming the tree out.
  //
  // Only pinch (ctrl/meta + wheel) is swallowed, and only on this page.
  // Keyboard zoom (Cmd/Ctrl + "+") is untouched, so the accessibility
  // path to a larger UI still works everywhere.
  useEffect(() => {
    const onDocWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    };
    // Safari doesn't send ctrlKey wheel events for pinch; it sends its
    // own non-standard gesture events instead.
    const onGesture = (e: Event) => e.preventDefault();
    document.addEventListener("wheel", onDocWheel, { passive: false });
    document.addEventListener("gesturestart", onGesture);
    document.addEventListener("gesturechange", onGesture);
    document.addEventListener("gestureend", onGesture);
    return () => {
      document.removeEventListener("wheel", onDocWheel);
      document.removeEventListener("gesturestart", onGesture);
      document.removeEventListener("gesturechange", onGesture);
      document.removeEventListener("gestureend", onGesture);
    };
  }, []);

  const panRef = useRef<{
    x: number;
    y: number;
    tx: number;
    ty: number;
    t: number;
  } | null>(null);
  // Multi-touch bookkeeping. Every touch pointer that lands on the
  // viewport is tracked here (last known client coords); the moment two
  // are down at once they become the pinch pair and panRef retires for
  // the rest of the gesture. Without this map a second finger's
  // pointerdown used to overwrite panRef and the two fingers fought over
  // a single-finger pan — the tree jittered instead of zooming, which on
  // a phone meant no gesture zoom at all.
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ idA: number; idB: number } | null>(null);
  // True once the pointer has travelled far enough for the gesture to be
  // a drag rather than a click. Only the canvas click branch consults
  // it — a drag that ends over the canvas must not be read as "zoom in
  // here", and at 3% zoom a 6 px wobble covers 200 canvas px.
  const panMovedRef = useRef(false);
  // True while the pointer hovers a card in canvas mode. Drives the
  // cursor (see `writeCursor` below) the same way a DOM card's native
  // `cursor: pointer` did before this band was canvas-only — otherwise
  // the whole 0.15–0.40 range would look permanently un-clickable.
  const canvasHoverRef = useRef(false);
  const hoverRafRef = useRef<number | null>(null);
  // Cursor is 100% imperative (no `cursor` in the viewport's JSX style —
  // see the note by that div) so a hover-driven change never waits on a
  // React render that might not be coming (a raw pointermove commits no
  // state). `writeCursor` is both the immediate writer (called directly
  // wherever panning/hovering state changes) and, via the reassert
  // effect after `onPointerUp` below, the "survive React's own render"
  // backstop `writeTransform` already relies on for the same reason.
  const writeCursor = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    vp.style.cursor = panRef.current
      ? "grabbing"
      : canvasHoverRef.current
        ? "pointer"
        : "grab";
  }, []);
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      const joinsMultiTouch = isTouch && activePointersRef.current.size > 0;
      const target = e.target as HTMLElement | null;
      // A second finger always joins the gesture, even when it lands on
      // a card or a line — bailing on those targets (as a first press
      // must, below) would leave the pinch tracking one finger while the
      // other selects a person mid-zoom.
      if (!joinsMultiTouch) {
        if (target?.closest('[data-node="true"]')) return;
        // Don't start a pan when the press lands on a relationship line —
        // the line owns the click for pin/unpin and we want a normal
        // click event chain (no pointer capture redirect).
        if (target?.closest('[data-line="true"]')) return;
      }
      if (isTouch) {
        activePointersRef.current.set(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
        });
        // Per-pointer capture on the same element is fine — each touch's
        // moves retarget here, which is exactly what the pinch needs.
        e.currentTarget.setPointerCapture(e.pointerId);
        // Fingers beyond the pinch pair are tracked (so cleanup stays
        // accurate) but take no part in the gesture.
        if (pinchRef.current) return;
        if (activePointersRef.current.size === 2) {
          const [idA, idB] = [...activePointersRef.current.keys()];
          cancelAnimations();
          beginGestureCull();
          pinchRef.current = { idA, idB };
          panRef.current = null;
          // The click synthesized after the gesture must never read as
          // select/zoom-here.
          panMovedRef.current = true;
          velSamplesRef.current.length = 0;
          showGestureUnderlay();
          writeCursor();
          return;
        }
      }
      cancelAnimations();
      if (!isTouch) e.currentTarget.setPointerCapture(e.pointerId);
      beginGestureCull();
      panRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: txRef.current,
        ty: tyRef.current,
        t: performance.now(),
      };
      panMovedRef.current = false;
      velSamplesRef.current.length = 0;
      // Neither this ref write nor setPointerCapture commits React
      // state, so nothing will re-run the reassert effect on its own —
      // without this call the cursor would only flip to "grabbing" once
      // something ELSE happened to trigger a render.
      writeCursor();
    },
    [cancelAnimations, writeCursor, beginGestureCull, showGestureUnderlay]
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const rect = rectRef.current;
      if (rect) {
        cursorRef.current = {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        };
      }
      const isTouch = e.pointerType === "touch";
      const pinch = pinchRef.current;
      if (isTouch && pinch) {
        const pts = activePointersRef.current;
        if (e.pointerId !== pinch.idA && e.pointerId !== pinch.idB) {
          // An extra finger — keep its bookkeeping fresh, nothing else.
          if (pts.has(e.pointerId)) {
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
          }
          return;
        }
        const prevA = pts.get(pinch.idA);
        const prevB = pts.get(pinch.idB);
        if (!prevA || !prevB || !rect) return;
        const cur = { x: e.clientX, y: e.clientY };
        pts.set(e.pointerId, cur);
        const curA = e.pointerId === pinch.idA ? cur : prevA;
        const curB = e.pointerId === pinch.idB ? cur : prevB;
        // applyPinch works in viewport-local coords (the space tx/ty
        // live in), so shift by the rect origin.
        const next = applyPinch(
          { scale: scaleRef.current, tx: txRef.current, ty: tyRef.current },
          { x: prevA.x - rect.left, y: prevA.y - rect.top },
          { x: prevB.x - rect.left, y: prevB.y - rect.top },
          { x: curA.x - rect.left, y: curA.y - rect.top },
          { x: curB.x - rect.left, y: curB.y - rect.top },
          minScaleRef.current,
          MAX_SCALE
        );
        scaleRef.current = next.scale;
        txRef.current = next.tx;
        tyRef.current = next.ty;
        applyTransform();
        return;
      }
      if (isTouch && activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
        });
      }
      // Hover-cursor feedback in canvas mode, throttled to one grid
      // hit-test per animation frame — trackpads and high-poll-rate mice
      // fire pointermove far faster than that query needs to run.
      // Skipped while panning: `writeCursor` already prioritises
      // "grabbing" over hover, so a hit-test mid-drag would only waste
      // work, and skipping it also means the hover state a drag started
      // with is what re-applies the instant it ends. Skipped for touch
      // outright: there is no cursor to update, so the per-move grid
      // query would be pure waste.
      if (
        !isTouch &&
        canvasModeRef.current &&
        !panRef.current &&
        hoverRafRef.current === null
      ) {
        hoverRafRef.current = requestAnimationFrame(() => {
          hoverRafRef.current = null;
          const cur = cursorRef.current;
          const ls = layoutStateRef.current;
          const s = scaleRef.current;
          const hovering =
            canvasModeRef.current && cur && ls && s > 0
              ? findNearestCard(
                  ls,
                  (cur.x - txRef.current) / s,
                  (cur.y - tyRef.current) / s,
                  SLOT.CARD_W * (s < FAR_SCALE ? 1 : 0.25),
                  SLOT.CARD_H * (s < FAR_SCALE ? 1 : 0.25)
                ) !== null
              : false;
          if (hovering !== canvasHoverRef.current) {
            canvasHoverRef.current = hovering;
            writeCursor();
          }
        });
      }
      const p = panRef.current;
      if (!p) return;
      if (
        !panMovedRef.current &&
        Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 5
      ) {
        panMovedRef.current = true;
        // Fires exactly once per real drag, the instant it stops being a
        // ≤5px wobble that could still turn out to be a click — never for
        // an actual click (see showGestureUnderlay's own comment for why
        // that matters at the mount-cap boundary).
        showGestureUnderlay();
      }
      const nx = p.tx + (e.clientX - p.x);
      const ny = p.ty + (e.clientY - p.y);
      // Cumulative-from-start ring; on release we average the last
      // ~100 ms by tail-vs-window-start subtraction. Robust to the
      // user pausing mid-drag before flicking.
      const samples = velSamplesRef.current;
      samples.push({ dx: nx - p.tx, dy: ny - p.ty, t: performance.now() });
      if (samples.length > 8) samples.shift();
      txRef.current = nx;
      tyRef.current = ny;
      applyTransform();
    },
    [applyTransform, writeCursor, showGestureUnderlay]
  );
  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const isTouch = e.pointerType === "touch";
      if (isTouch) activePointersRef.current.delete(e.pointerId);
      const pinch = pinchRef.current;
      if (isTouch && pinch) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        if (e.pointerId !== pinch.idA && e.pointerId !== pinch.idB) {
          // An extra finger lifted; the pinch pair is still down.
          return;
        }
        pinchRef.current = null;
        const remaining = [...activePointersRef.current.values()];
        if (remaining.length >= 1) {
          // Hand off to a fresh one-finger pan from the surviving
          // finger. Fresh baseline and an EMPTY velocity history —
          // pinch-era samples would compute a garbage fling on release.
          const pt = remaining[remaining.length - 1];
          panRef.current = {
            x: pt.x,
            y: pt.y,
            tx: txRef.current,
            ty: tyRef.current,
            t: performance.now(),
          };
          panMovedRef.current = true;
          velSamplesRef.current.length = 0;
          // Cull-throttle window deliberately stays open for the pan.
          return;
        }
        // No rubber-band to spring back from — applyPinch hard-clamps —
        // so ending the cull window is all the cleanup there is.
        endGestureCull();
        return;
      }
      const wasPanning = panRef.current != null;
      panRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      // End the cull-throttle window: refresh culling once now so the
      // visible set snaps to wherever the pan ended. If a fling follows,
      // startInertia re-opens the window itself and closes it when the
      // fling settles — it must be called after this, never before.
      endGestureCull();
      if (!wasPanning) return;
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
    [startInertia, endGestureCull]
  );
  // iOS fires pointercancel when the system claims a touch (edge swipe,
  // notification pull) — even with touch-action: none, and possibly for
  // one finger while another stays down. A stale entry in the pointer
  // map is the classic phantom-pinch bug, so cancel tears down the whole
  // gesture unconditionally rather than doing per-pointer bookkeeping.
  const onPointerCancel = useCallback(
    (e: React.PointerEvent) => {
      activePointersRef.current.clear();
      pinchRef.current = null;
      panRef.current = null;
      velSamplesRef.current.length = 0;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      endGestureCull();
      writeCursor();
    },
    [endGestureCull, writeCursor]
  );

  // Re-apply the cursor after every render — React resets inline style,
  // same reason `writeTransform` has its own unconditional reassert
  // effect above. A separate effect (rather than folding this into that
  // one) only because `panRef`/`canvasHoverRef` aren't declared until
  // here.
  useLayoutEffect(() => {
    writeCursor();
  });

  // Tweened button zoom — anchors at viewport center so buttons feel
  // calm and predictable.
  const zoomBy = useCallback(
    (factor: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const px = rect.width / 2;
      const py = rect.height / 2;
      const prev = scaleRef.current;
      const next = Math.max(
        minScaleRef.current,
        Math.min(MAX_SCALE, prev * factor)
      );
      if (next === prev) return;
      const r = next / prev;
      animateTo(
        next,
        px - (px - txRef.current) * r,
        py - (py - tyRef.current) * r
      );
    },
    [animateTo]
  );

  // Click handling while the canvas owns the view. It is
  // `pointer-events: none`, so the click lands on the viewport and we
  // resolve it ourselves against the same grid index the card cull uses.
  //
  // Two behaviours, split at FAR_CLICK_ZOOM_SCALE: further out than that
  // a card paints under ~17 px wide and there is no honest way to say
  // which of three overlapping specks the user meant, so a click means
  // "take me closer here" and zooms toward the point. Closer in, it
  // means what it always means — select that person, with hit-test
  // slack that shrinks at FAR_SCALE: a full card's worth below it, where
  // precision clicking on a speck is unrealistic, down to a quarter
  // card at and above it, where cards are legible minicards and a
  // generous slack would feel like clicking through to the wrong
  // person instead of a helpful near-miss margin.
  const handleCanvasClick = useCallback(
    (clientX: number, clientY: number) => {
      const vp = viewportRef.current;
      if (!vp || !layoutState) return;
      const rect = rectRef.current ?? vp.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const s = scaleRef.current;
      if (!(s > 0)) return;
      if (s < FAR_CLICK_ZOOM_SCALE) {
        const next = Math.min(MAX_SCALE, s * FAR_CLICK_ZOOM_FACTOR);
        const r = next / s;
        animateTo(
          next,
          px - (px - txRef.current) * r,
          py - (py - tyRef.current) * r
        );
        return;
      }
      const cx = (px - txRef.current) / s;
      const cy = (py - tyRef.current) / s;
      const slackFactor = s < FAR_SCALE ? 1 : 0.25;
      const bestId = findNearestCard(
        layoutState,
        cx,
        cy,
        SLOT.CARD_W * slackFactor,
        SLOT.CARD_H * slackFactor
      );
      if (bestId) inspectPerson(bestId);
    },
    [layoutState, animateTo, inspectPerson]
  );

  // Depend on the edges array directly so a layout result that produces
  // the same edge reference (worker-side stability) can skip the rebuild.
  // Today layoutState always changes => edges always changes; this is
  // future-proofing for the worker-side dedupe in 2B.
  const edgesForPaths = layoutState?.layout.edges ?? null;
  const edgePaths = useMemo(() => {
    if (!edgesForPaths) return null;
    return buildEdgePaths(edgesForPaths);
  }, [edgesForPaths]);

  // Windowed edge layer. At 13k people the routed-edge list runs to tens
  // of thousands of segments, and every family is its own <path> element
  // so it can carry a hover handler. Mounting all of them costs real
  // memory and real time on every re-render, and the SVG never clips
  // them for us — `overflow: visible` below is deliberate and load-
  // bearing (see the comment on the <svg>), so a smaller viewBox would
  // change nothing. The only way to pay less is to not mount what is
  // nowhere near the viewport.
  //
  // The bboxes come from buildEdgePaths, computed while the numeric
  // geometry still exists. The filter is a linear pass over the segment
  // list at cull rate (≤ 6 Hz during a gesture), well under a
  // millisecond at this scale.
  //
  // ?diag=1 renders the layer UNWINDOWED on purpose: the diagnostics it
  // exists for (out-of-bounds coordinates, non-finite points) are
  // precisely the geometry a viewport filter would hide.
  const visibleEdges = useMemo(() => {
    if (!edgePaths) return null;
    void viewVer;
    // Stroke widths are authored in SCREEN pixels but the SVG lives
    // inside the scaled canvas, so they have to be divided by the zoom
    // to keep their apparent weight. This used to be
    // `vectorEffect="non-scaling-stroke"`, which does the same thing —
    // except the browser re-tessellates every stroke on the GPU-composited
    // layer on EVERY scale change, i.e. 60 times a second while the wheel
    // is moving, over a path set covering the whole viewport. That is why
    // zooming juddered where panning didn't. Recomputing the width at
    // cull rate instead means a gesture composites the strokes as a plain
    // texture; the only cost is up to ~160 ms of slightly-off line weight
    // mid-gesture, which is invisible next to the motion itself.
    // Clamped at 1 so zooming IN never fattens the lines.
    const strokeScale = 1 / Math.min(1, Math.max(0.05, scaleRef.current));
    if (diag) {
      return {
        familyPaths: edgePaths.familyPaths,
        longBusCurves: edgePaths.longBusCurves,
        partnerThin: edgePaths.partnerThin,
        crossGen: edgePaths.crossGen,
        endedPartner: edgePaths.endedPartner,
        endedLabels: edgePaths.endedLabels,
        familyKeys: null as Set<string> | null,
        strokeScale,
      };
    }
    // Canvas mode hands the whole edge layer to TreeCanvas — mounting
    // even the windowed subset would put thousands of <path> elements
    // back on screen, which is the cost we just removed.
    if (canvasMode) {
      return {
        familyPaths: EMPTY_FAMILY_PATHS,
        longBusCurves: "",
        partnerThin: "",
        crossGen: "",
        endedPartner: "",
        endedLabels: EMPTY_ENDED_LABELS,
        familyKeys: EMPTY_FAMILY_KEYS as Set<string> | null,
        strokeScale,
      };
    }
    const r = visibleRect();
    const hit = (b: PathBBox) =>
      b.maxX >= r.minX &&
      b.minX <= r.maxX &&
      b.maxY >= r.minY &&
      b.minY <= r.maxY;
    const joinVisible = (segs: PathSegment[]): string => {
      const parts: string[] = [];
      for (const s of segs) if (hit(s.bbox)) parts.push(s.d);
      return parts.join(" ");
    };
    const familyPaths = edgePaths.familyPaths.filter((fp) => hit(fp.bbox));
    const familyKeys = new Set(familyPaths.map((fp) => fp.familyKey));
    const longBusCurves = joinVisible(edgePaths.longBusCurveSegs);
    const partnerThin = joinVisible(edgePaths.partnerThinSegs);
    const crossGen = joinVisible(edgePaths.crossGenSegs);
    const endedPartner = joinVisible(edgePaths.endedPartnerSegs);
    return {
      familyPaths,
      longBusCurves,
      partnerThin,
      crossGen,
      endedPartner,
      endedLabels: edgePaths.endedLabels.filter(
        (l) => l.x >= r.minX && l.x <= r.maxX && l.y >= r.minY && l.y <= r.maxY
      ),
      familyKeys,
      strokeScale,
    };
  }, [edgePaths, diag, viewVer, visibleRect, canvasMode]);

  // Stable handler refs for <FamilyPath>. Recreating these inline per
  // render would defeat the memo bailout below.
  const handleFamilyEnter = useCallback((key: string) => {
    // Ignore hover while the canvas is moving. A wheel-pan or a fling
    // sweeps hundreds of family paths under a stationary cursor, and each
    // crossing is a setState that re-renders the whole edge layer — a
    // second render storm layered on top of the pan itself, and visually
    // a strobe of highlight/dim. Pointer drags don't need this (pointer
    // capture retargets boundary events away from the paths), but wheel
    // and inertia both do. handleFamilyLeave stays ungated so a hover
    // that started before the gesture still clears.
    if (gestureActiveRef.current || rafRef.current !== null) return;
    setHoveredFamily(key);
  }, []);
  const handleFamilyLeave = useCallback(() => {
    setHoveredFamily(null);
  }, []);
  const handleFamilyClick = useCallback((key: string) => {
    setPinnedFamily(key);
  }, []);

  // Sanity-check the highlight key against what is actually RENDERED. If
  // hover or pin state was set against an OLD layout and we re-rendered
  // with a different one (focal changed, gens slider moved, mode
  // switched) before pointerLeave / pin-clear could fire, the key may not
  // exist any more. Without this check, `isOther` is true for EVERY path
  // and the whole tree dims to 18% opacity — at low zoom that's
  // effectively invisible (1.14.png). Resolving against the rendered set
  // makes that failure mode impossible: a stale key reads as "not
  // highlighted" and the tree renders normal.
  //
  // Since the edge layer became windowed, "rendered" also means "inside
  // the viewport". A path that scrolls off screen is unmounted WITHOUT
  // firing pointerleave — the browser only sends boundary events to
  // elements that exist — so validating against the full layout would
  // reproduce 1.14.png exactly: everything dimmed, nothing highlighted,
  // and no pointer event coming to undo it.
  //
  // Hover takes precedence over pin so the user can preview a different
  // family while one is pinned; on pointerLeave the pin re-asserts.
  const effectiveHoveredFamily = useMemo<string | null>(() => {
    if (!visibleEdges) return null;
    const candidate = hoveredFamily ?? pinnedFamily;
    if (candidate === null) return null;
    if (visibleEdges.familyKeys) {
      return visibleEdges.familyKeys.has(candidate) ? candidate : null;
    }
    for (const fp of visibleEdges.familyPaths) {
      if (fp.familyKey === candidate) return candidate;
    }
    return null;
  }, [hoveredFamily, pinnedFamily, visibleEdges]);

  // Drop stale hover state once its family leaves the rendered set. The
  // memo above already stops it from dimming the canvas, but leaving the
  // state set would make the highlight reappear the moment the family
  // pans back into view — with the pointer nowhere near it. `pinnedFamily`
  // deliberately survives: a pin is an explicit choice, and panning back
  // to it SHOULD restore the highlight.
  useEffect(() => {
    if (hoveredFamily === null) return;
    const keys = visibleEdges?.familyKeys;
    if (!keys) return;
    if (keys.has(hoveredFamily)) return;
    // Pushed past a microtask for the same reason as the main-thread
    // layout fallback above: the project's `react-hooks/set-state-in-
    // effect` rule forbids a synchronous setState in an effect body.
    // Nothing depends on this landing in the same tick — the memo above
    // has already stopped the stale key from dimming anything; this is
    // only about not letting it come back to life.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setHoveredFamily(null);
    });
    return () => {
      cancelled = true;
    };
  }, [hoveredFamily, visibleEdges]);

  // Diagnostic counts — non-finite coords, out-of-bounds edges, by-kind tally.
  // Computed only when ?diag=1 is set; surfaced via console group on layout
  // change AND the toolbar strip below. Used to tell whether the
  // selective "some lines invisible" bug is a producer issue (non-finite
  // coords poisoning a joined family path) or a clipping issue (edges
  // beyond the SVG viewport's 0..canvasW/H box).
  const diagStats = useMemo(() => {
    if (!diag || !layoutState) return null;
    const e = layoutState.layout.edges;
    const nonFinite = e.filter((x) =>
      x.points.some((p) => !Number.isFinite(p))
    );
    const oob = e.filter((x) =>
      x.points.some((p, i) =>
        i % 2 === 0
          ? p < 0 || p > layoutState.canvasW
          : p < 0 || p > layoutState.canvasH
      )
    );
    const byKind: Record<string, number> = {};
    for (const x of e) byKind[x.kind] = (byKind[x.kind] ?? 0) + 1;
    return {
      total: e.length,
      nonFinite,
      oob,
      byKind,
    };
  }, [diag, layoutState]);

  useEffect(() => {
    if (!diag || !layoutState || !diagStats) return;
    console.group("[V6 diag] layout", { focusedId: currentFocusId, mode, gensUp, gensDown });
    console.log({
      totalEdges: diagStats.total,
      byKind: diagStats.byKind,
      nonFiniteCount: diagStats.nonFinite.length,
      oobCount: diagStats.oob.length,
      bbox: layoutState.layout.bbox,
      canvas: { w: layoutState.canvasW, h: layoutState.canvasH },
    });
    if (diagStats.nonFinite.length) {
      console.warn("[V6 diag] non-finite edges:", diagStats.nonFinite);
    }
    if (diagStats.oob.length > 0 && diagStats.oob.length < 50) {
      console.warn("[V6 diag] out-of-bounds edges:", diagStats.oob);
    }
    console.groupEnd();
  }, [diag, layoutState, diagStats, currentFocusId, mode, gensUp, gensDown]);

  // Packed dot/minicard geometry for TreeCanvas: one pass over the
  // layout, reused for every frame until the layout itself changes.
  // Deliberately independent of focus and viewport — 13k people is ~1 ms
  // to build but we still don't want to pay it on every pan.
  const canvasDots = useMemo<TreeCanvasDots | null>(() => {
    if (!layoutState || !base) return null;
    const nodes = layoutState.layout.nodes;
    const xy = new Float32Array(nodes.size * 2);
    const cls = new Uint8Array(nodes.size);
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    let i = 0;
    for (const [id, n] of nodes) {
      const p = base.indexes.personById.get(id);
      // Same rule as the card cull: a layout node with no person record
      // is a stale id, not a person, and must not paint.
      if (!p) continue;
      xy[i * 2] = n.x + slotPad;
      xy[i * 2 + 1] = n.y;
      const g = p.gender === "M" ? 0 : p.gender === "V" ? 1 : 2;
      cls[i] = p.hidden ? g + 3 : g;
      i++;
    }
    return { xy, cls, count: i };
  }, [layoutState, base]);

  // Flattened connector polylines. Built once per layout for the same
  // reason. No viewport windowing: TreeCanvas draws the whole tree
  // regardless of scale, so a per-frame filter would cost more than it
  // saves.
  const canvasEdges = useMemo<TreeCanvasEdges | null>(() => {
    if (!layoutState) return null;
    const edges = layoutState.layout.edges;
    let total = 0;
    for (const e of edges) total += e.points.length;
    if (total === 0 || total > FAR_EDGE_POINT_BUDGET) return null;
    const xy = new Float32Array(total);
    const starts = new Uint32Array(edges.length + 1);
    let at = 0;
    for (let i = 0; i < edges.length; i++) {
      starts[i] = at;
      const pts = edges[i].points;
      for (let p = 0; p < pts.length; p++) xy[at++] = pts[p];
    }
    starts[edges.length] = at;
    return { xy, starts, count: edges.length };
  }, [layoutState]);

  // Backlinks: resolve the trail to people, minus the person in view.
  // A person the payload no longer knows (deleted in another tab, or
  // dropped by a "show hidden" toggle) is skipped rather than rendered
  // as a link that goes nowhere. Memoized because <BackTrail> is
  // memo()'d and this array was its only unstable prop — rebuilt on
  // every render, it re-rendered the trail on every cull tick of every
  // pan.
  // `unnamedLabel`, not `t`, for the reason given where it is defined:
  // the translator's identity changes every render, so depending on it
  // would defeat the memo entirely.
  const trailPeople = useMemo(() => {
    if (!base) return [];
    return trail.slice(0, -1).flatMap((id) => {
      const p = base.indexes.personById.get(id);
      return p ? [{ id, name: p.name || unnamedLabel }] : [];
    });
  }, [trail, base, unnamedLabel]);

  const canvasFocus = useMemo(() => {
    if (!layoutState) return null;
    const n = layoutState.layout.nodes.get(selectedPersonId);
    if (!n) return null;
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    return { x: n.x + slotPad, y: n.y };
  }, [layoutState, selectedPersonId]);

  // Memoized viewport-culled card list. The loop iterates every node in
  // the layout (~13k for a large tree), so re-running it on every
  // hover/search keystroke is wasteful when nothing layout-relevant
  // has changed. Deps cover everything that can affect the produced
  // React elements: layout shape, payload (person lookups), focus halo,
  // navigation callback, and viewport (`viewVer` bumps on pan/zoom and
  // on the ResizeObserver firing). Refs are read inside the memo body —
  // permitted because the file already opts out of `react-hooks/refs`.
  //
  // Below LOW_DETAIL_EXIT_SCALE, TreeCanvas draws every person — full
  // PersonCards are the DOM layer's only render mode now, mounted only
  // above that threshold, where a card already paints at a legible
  // width. See `canvasMode` for the handover.
  //
  // Overflow is handled by the centre-priority sort further down, not by
  // stopping the scan: see the comment there.
  const cardsView = useMemo(() => {
    if (!layoutState || !base) return null;
    void viewVer;
    // Canvas mode: TreeCanvas draws every person, so the DOM layer
    // mounts nobody. This is the fix for the zoom-out meltdown — not a
    // smaller cap, but zero elements.
    if (canvasMode) {
      cardCandidatesRef.current = 0;
      mountedCardsRef.current = 0;
      return null;
    }
    const { minX: visMinX, maxX: visMaxX, minY: visMinY, maxY: visMaxY, centerX, centerY } =
      visibleRect();
    const cap = isMobileLayout ? HARD_MOUNT_CAP_MOBILE : HARD_MOUNT_CAP;
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    // Collect ALL visible candidates first, then decide which survive
    // the cap — see the sort below for why stopping at the cap mid-scan
    // was itself a flicker source.
    const candidates: Array<{
      id: string;
      left: number;
      top: number;
      person: TreePerson;
    }> = [];
    // Prefer the worker-built grid index. The grid returns candidate
    // ids whose card *might* overlap the visible rect; each card is
    // then precision-tested below (a card in a cell that's only
    // clipping a corner of the query may fall fully outside it).
    // Generators emit duplicate ids for cards spanning multiple
    // visible cells; the `seen` Set drops them at near-zero cost.
    const grid = layoutState.grid;
    const seen = grid ? new Set<string>() : null;
    const idIter: Iterable<string> = grid
      ? queryGrid(grid, visMinX, visMinY, visMaxX, visMaxY)
      : layoutState.layout.nodes.keys();
    for (const id of idIter) {
      if (seen) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      const n = layoutState.layout.nodes.get(id);
      if (!n) continue;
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
      // Filter BEFORE the cap, not after: a layout node with no person
      // record (a stale id after a delete, a payload/layout race) must
      // not consume one of the cap's slots and push a real card off.
      const person = base.indexes.personById.get(id);
      if (!person) continue;
      candidates.push({ id, left: cardLeft, top: n.y, person });
    }

    // Cap overflow: mount the cards NEAREST THE VIEWPORT CENTRE.
    // Previously the scan simply stopped at the cap, so the surviving
    // set was whatever the grid happened to yield first — row-major
    // cell order. Panning re-ordered that iteration, which meant cards
    // in the MIDDLE of the screen popped in and out while cards at the
    // edge stayed. Distance-from-centre is stable under panning: a card
    // only drops out once it is genuinely further from the centre than
    // `cap` others, and it drops out at the periphery where it belongs.
    // `centerX`/`centerY` are motion-biased during a fast pan (see
    // viewport-cull.ts), so when the cap bites it's the TRAILING band
    // that gets shed, not the pre-mounted leading strip the velocity
    // lookahead exists to protect. Sorted only on overflow — the common
    // case pays nothing.
    cardCandidatesRef.current = candidates.length;
    if (candidates.length > cap) {
      candidates.sort((a, b) => {
        const adx = a.left + SLOT.CARD_W / 2 - centerX;
        const ady = a.top + SLOT.CARD_H / 2 - centerY;
        const bdx = b.left + SLOT.CARD_W / 2 - centerX;
        const bdy = b.top + SLOT.CARD_H / 2 - centerY;
        const da = adx * adx + ady * ady;
        const db = bdx * bdx + bdy * bdy;
        if (da !== db) return da - db;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      candidates.length = cap;
    }

    const out: React.ReactNode[] = [];
    for (const c of candidates) {
      const hintCount = hintCounts.get(c.id);
      out.push(
        <FullDetailCardWrapper
          key={c.id}
          left={c.left}
          top={c.top}
          person={c.person}
          focused={c.id === selectedPersonId}
          onFocus={inspectPerson}
          hintCount={hintCount}
          hintCountLabel={
            hintCount ? t("findsCountBadge", { count: hintCount }) : undefined
          }
        />
      );
    }
    mountedCardsRef.current = out.length;
    return out;
  }, [
    layoutState,
    base,
    selectedPersonId,
    inspectPerson,
    hintCounts,
    t,
    viewVer,
    visibleRect,
    canvasMode,
    isMobileLayout,
  ]);

  // ?diag=1 only: when the settled view shows zero DOM card candidates,
  // tell a real void apart from a real cull bug by re-deriving the same
  // visible-rect test as cardsView above, but scanning every node
  // directly instead of going through the grid. truth=0 confirms the
  // viewport is genuinely empty; truth>0 would mean the grid disagrees
  // with the layout it was built from — a regression this field
  // instrument exists to catch. Declared after cardsView so
  // cardCandidatesRef reflects this same render pass (same ordering
  // contract the JSX diag strip below already relies on). O(nodes) is
  // fine here — diag mode already unwindows the whole edge layer for
  // the same "not optimized, just honest" reason.
  const diagVoidTruth = useMemo(() => {
    if (!diag || !layoutState || canvasMode) return null;
    if (cardCandidatesRef.current > 0) return null;
    void viewVer;
    const { minX: visMinX, maxX: visMaxX, minY: visMinY, maxY: visMaxY } =
      visibleRect();
    const slotPad = (SLOT.SLOT_W - SLOT.CARD_W) / 2;
    let truth = 0;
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
      if (!base?.indexes.personById.get(id)) continue;
      truth++;
    }
    return truth;
  }, [diag, layoutState, viewVer, visibleRect, canvasMode, base]);

  if (error) {
    if (share) {
      // A session-less visitor has no "last save" to reassure them
      // about — treeErrorBody's wording is meaningless here. The 404
      // case (root gone, link revoked mid-session) gets the same
      // friendly copy the share pages themselves show; anything else
      // (a network hiccup, a rate limit) gets a generic apology with no
      // technical message, since there is no support relationship on
      // the other end of an anonymous link to hand a stack trace to.
      const isGone = error === "payload fetch 404";
      return (
        <div className="p-4 text-sm text-neutral-600">
          <p className="font-medium text-neutral-900">{t("shareGoneTitle")}</p>
          <p className="mt-1">{isGone ? t("shareGoneBody") : t("shareErrorBody")}</p>
        </div>
      );
    }
    return (
      <div className="p-4 text-sm text-red-600">
        <p className="font-medium">{t("treeErrorTitle")}</p>
        <p className="mt-1 text-neutral-600">{t("treeErrorBody")}</p>
        {/* Raw message kept, quietly, so a support screenshot still
            carries the technical cause. */}
        <p className="mt-2 font-mono text-[11px] text-neutral-400">{error}</p>
      </div>
    );
  }
  if (!base || !counts) {
    return <div className="p-4 text-sm text-neutral-500">{t("loadingTree")}</div>;
  }
  if (!layoutState || !visibleEdges) {
    return (
      <div className="p-4 text-sm text-neutral-500">{t("computingLayout")}</div>
    );
  }

  const focusedPerson = base.indexes.personById.get(currentFocusId);
  const selectedPerson = base.indexes.personById.get(selectedPersonId);
  // The records overlay's focus, in the same shape records/page.tsx
  // already builds server-side. `!hidden` is an explicit check, not just
  // reliance on RLS — an owner CAN read a hidden person, and this is the
  // one surface that would otherwise offer to send their name to an
  // external index.
  const recordsFocusPerson = recordsFocusId
    ? base.indexes.personById.get(recordsFocusId)
    : undefined;
  // Re-read from the live index every render, so a person edited or
  // deleted while the scene is open is noticed here rather than inside
  // the overlay. Eligibility is re-checked too: the drawer only offers
  // the button for someone recorded as deceased, but the payload can
  // change under an open overlay.
  const reunionPerson = reunionPersonId
    ? base.indexes.personById.get(reunionPersonId)
    : undefined;
  const recordsFocus =
    recordsFocusPerson && !recordsFocusPerson.hidden
      ? {
          id: recordsFocusPerson.id,
          name: recordsFocusPerson.name || "N.N.",
          deceased: recordsFocusPerson.alive === false,
        }
      : null;
  const activeFilter =
    FILTER_OPTIONS.find((o) => o.value === mode) ?? FILTER_OPTIONS[0];
  // Which sliders the current view actually reads. "Close family" bounds
  // both directions; "this branch" has no upward component at all, so its
  // ancestors slider would be a control with nothing behind it. The rest
  // take the whole reachable tree. Rather than letting a slider sit there
  // doing nothing, disable it and say why.
  const gensUpApplies = mode === "production";
  const gensDownApplies = mode === "production" || mode === "branch";
  const generationsApply = gensUpApplies || gensDownApplies;

  return (
    // h-full, not calc(100vh - 50px): the tree layout owns the header
    // height now, so the viewer just fills whatever box it is given.
    <div data-perf-refreshing={refreshing} className="flex h-full flex-row">
      <div className="flex min-w-0 flex-1 flex-col">
      {refreshFailed&&<p role="status" className="px-4 py-1 text-xs text-neutral-600"><button onClick={()=>setReloadKey(value=>value+1)}>{t("retryLoad")}</button></p>}
      {/* Toolbar. Two rows: the controls a family member actually touches on
          top, a quiet status line underneath. Engine version, render
          timings, edge counts and lint are developer signals — they moved
          into the ?diag=1 row so the customer-facing bar reads as a product
          rather than a debug console. */}
      <div className="border-b border-neutral-200 bg-white">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-[13px] text-neutral-700">
          {/* Below md the search stretches and its dropdowns pin to both
              edges; at md+ it keeps the fixed desktop widths. */}
          <div className="relative min-w-0 flex-1 md:flex-none">
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            >
              <circle cx="9" cy="9" r="5.5" />
              <path d="M13.2 13.2 17.5 17.5" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              // The result buttons preventDefault on mousedown, so focus
              // never leaves the input when one is picked — a blur here
              // is a genuine click somewhere else.
              onBlur={() => setSearchOpen(false)}
              onKeyDown={onSearchKeyDown}
              placeholder={t("toolbarSearchPlaceholder")}
              aria-label={t("toolbarSearchPlaceholder")}
              title={t("searchHelp")}
              role="combobox"
              aria-expanded={resultsVisible}
              aria-controls="tree-search-results"
              aria-autocomplete="list"
              aria-activedescendant={
                resultsVisible
                  ? `tree-search-result-${activeResult}`
                  : undefined
              }
              className="w-full rounded-md border border-neutral-300 bg-white py-1.5 pl-8 pr-2.5 text-[13px] text-neutral-800 shadow-sm outline-none placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 md:w-52"
            />
            {resultsVisible ? (
              <ul
                id="tree-search-results"
                role="listbox"
                className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg md:right-auto md:w-80"
              >
                {searchResults.map((r, i) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      id={`tree-search-result-${i}`}
                      role="option"
                      aria-selected={i === activeResult}
                      // Mouse-down rather than click: the input's blur
                      // would otherwise close the list out from under
                      // the press. Deliberately NOT pointerdown — on
                      // touch, pointerdown fires when a scroll starts,
                      // which would select a result the user only meant
                      // to scroll past; the synthesized mousedown fires
                      // only on a completed tap, which is exactly right.
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickResult(r.id);
                      }}
                      onMouseEnter={() => setActiveResult(i)}
                      className={`flex w-full items-baseline justify-between gap-2 px-3 py-1.5 text-left text-[13px] ${
                        i === activeResult ? "bg-blue-50" : "hover:bg-neutral-50"
                      }`}
                    >
                      <span className="min-w-0 truncate">
                        {r.name}
                        {r.via ? (
                          // The row does not say what was typed, so it
                          // says why it is here instead.
                          <span className="ml-1.5 text-[11px] text-neutral-400">
                            ≈ {r.via}
                          </span>
                        ) : null}
                      </span>
                      {r.sub ? (
                        <span className="shrink-0 text-neutral-500">
                          {r.sub}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {/* Gated on the deferred query, not the live one, so the
                message never flashes in the gap between a keystroke and
                the scan that answers it. */}
            {searchOpen && queryDeferred.trim() && searchResults.length === 0 ? (
              <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-md border border-neutral-200 bg-white px-3 py-2 text-[12px] text-neutral-500 shadow-lg md:right-auto md:w-80">
                {t("searchNoResults")}
              </div>
            ) : null}
          </div>

          {/* Phone-only: the view filter, generation sliders and
              show-hidden toggle live in a sheet behind this one button —
              inline they wrap the toolbar to four rows and bury the
              canvas. The sheet also renders each control's help text as
              a static caption, which on desktop only exists in the (i)
              hover tooltips. */}
          <button
            type="button"
            onClick={() => setMobileViewOpen(true)}
            aria-label={t("toolbarViewLabel")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-neutral-700 shadow-sm md:hidden"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
              className="h-4 w-4"
            >
              <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />
            </svg>
          </button>

          {/* Desktop-only middle cluster. display:contents so at md+ the
              children sit in the toolbar row exactly as before the
              wrapper existed. */}
          <div className="hidden md:contents">

          <ToolbarDivider />

          <div className="flex items-center gap-1.5">
            <span className="text-neutral-500">{t("toolbarViewLabel")}</span>
            <div ref={filterRef} className="relative">
              <button
                type="button"
                onClick={() => setFilterOpen((o) => !o)}
                aria-haspopup="listbox"
                aria-expanded={filterOpen}
                className="flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-medium text-neutral-800 shadow-sm hover:bg-neutral-50"
              >
                <span>{t(activeFilter.labelKey)}</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 10 6"
                  fill="currentColor"
                  className="h-1.5 w-2.5 text-neutral-400"
                >
                  <path d="M0 0h10L5 6z" />
                </svg>
              </button>
              {filterOpen ? (
                <ul
                  role="listbox"
                  className="absolute left-0 top-full z-30 mt-1 w-72 overflow-visible rounded-md border border-neutral-200 bg-white py-1 shadow-lg"
                >
                  {FILTER_OPTIONS.map((opt) => {
                    const count =
                      opt.value === "production"
                        ? null
                        : opt.value === "extended"
                          ? counts.extended
                          : opt.value === "strict-lineage"
                            ? counts.strictLineage
                            : opt.value === "branch"
                              ? counts.branch
                              : counts.everyone;
                    const label = t(opt.labelKey);
                    return (
                      <FilterOptionRow
                        key={opt.value}
                        label={label}
                        count={count}
                        description={t(opt.descriptionKey)}
                        infoLabel={t("moreInfoAbout", { label })}
                        active={mode === opt.value}
                        onSelect={() => {
                          setMode(opt.value);
                          setFilterOpen(false);
                        }}
                      />
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </div>

          <ToolbarDivider />

          <div
            className="flex items-center gap-3"
            title={generationsApply ? undefined : t("toolbarGenerationsFixed")}
          >
            <span
              className={`flex items-center ${gensUpApplies ? "" : "opacity-40"}`}
            >
              <GenerationSlider
                label={t("toolbarAncestors")}
                tip={t("toolbarAncestorsTip")}
                infoLabel={t("moreInfoAbout", { label: t("toolbarAncestors") })}
                min={GENS_UP_MIN}
                max={GENS_UP_MAX}
                value={gensUp}
                disabled={!gensUpApplies}
                onChange={setGensUp}
              />
            </span>
            <span
              className={`flex items-center ${gensDownApplies ? "" : "opacity-40"}`}
            >
              <GenerationSlider
                label={t("toolbarDescendants")}
                tip={t("toolbarDescendantsTip")}
                infoLabel={t("moreInfoAbout", {
                  label: t("toolbarDescendants"),
                })}
                min={GENS_DOWN_MIN}
                max={GENS_DOWN_MAX}
                value={gensDown}
                disabled={!gensDownApplies}
                onChange={setGensDown}
              />
            </span>
          </div>

          {canManagePrivacy ? (
            <>
              <ToolbarDivider />
              <span className="flex items-center gap-1.5">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showHidden}
                    onChange={(e) => setShowHidden(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  <span className="text-neutral-600">
                    {t("toolbarShowHidden")}
                  </span>
                </label>
                <InfoButton
                  ariaLabel={t("moreInfoAbout", {
                    label: t("toolbarShowHidden"),
                  })}
                  text={t("toolbarShowHiddenTip")}
                  side="bottom"
                />
              </span>
            </>
          ) : null}

          </div>

          {/* Pushed to the far end so these read as things you DO with the
              view, not as more ways to filter it. Below md the labels
              drop and these are icon buttons beside the search box. */}
          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            <div className="flex items-center rounded-lg border border-neutral-200/60 bg-white p-0.5">
            {/* Only for people who could invite a member anyway — sharing
                a link is the same decision as an invitation, narrower.
                The server action re-checks both. Always visible (not
                gated on branch mode) so it doesn't require switching
                views first to discover it exists. */}
            {canManagePrivacy ? (
              <ShareDialog
                treeId={treeId}
                persons={base.payload.persons}
                indexes={base.indexes}
                currentFocusId={currentFocusId}
                currentMode={mode}
                currentGensUp={gensUp}
                currentGensDown={gensDown}
                memberRole={memberRole}
                onPreviewBranch={(rootId, depth, previewMode) => {
                  setMode(previewMode ?? "branch");
                  setGensDown(depth);
                  if (rootId !== currentFocusId) navigateToFocus(rootId);
                }}
                initialOpen={openShareOnMount}
              />
            ) : null}

            {canManagePrivacy ? <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-neutral-200" /> : null}
            <details className="group relative" onKeyDown={e => { if (e.key === "Escape") { e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); } }}>
              <summary className={`${TOOLBAR_GHOST_ACTION} list-none cursor-pointer px-0 group-open:bg-neutral-100 group-open:text-neutral-900 [&::-webkit-details-marker]:hidden`} aria-label={t("navMenu")} title={t("navMenu")}>
                <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className={TOOLBAR_ACTION_ICON}>
                  <circle cx="3" cy="8" r="1.25" />
                  <circle cx="8" cy="8" r="1.25" />
                  <circle cx="13" cy="8" r="1.25" />
                </svg>
              </summary>
              <div className="absolute right-0 top-full z-50 mt-2 min-w-48 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-lg">
            <a
              href={
                share
                  ? `/share/${share.code}/print`
                  : `/t/${treeId}/print/${currentFocusId}?view=${mode}&gensUp=${gensUp}&gensDown=${gensDown}`
              }
              target="_blank"
              rel="noopener"
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-100"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={TOOLBAR_ACTION_ICON}
              >
                <path d="M4.6 6V2.6h6.8V6" />
                <path d="M4.6 11.4H3.4A1.4 1.4 0 0 1 2 10V7.6a1.4 1.4 0 0 1 1.4-1.4h9.2A1.4 1.4 0 0 1 14 7.6V10a1.4 1.4 0 0 1-1.4 1.4h-1.2" />
                <path d="M4.6 9.6h6.8v3.8H4.6z" />
              </svg>
              <span>{t("toolbarPrint")}</span>
            </a>
              </div>
            </details>
            </div>

            {/* Opening the AI panel closes the drawer: they share the slot.
                Absent in share mode — the chat route needs a session and
                would just 401 for an anonymous visitor. */}
            {share ? null : (
              <button
                type="button"
                onClick={() => {
                  setAiOpen((open) => {
                    if (!open) {
                      setDrawerOpen(false);
                      // On a phone the panel is full-screen; the peek
                      // bar underneath it would just leak taps.
                      setPeekOpen(false);
                    }
                    return !open;
                  });
                }}
                aria-label={t("aiPanelTitle")}
                title={t("aiPanelTitle")}
                aria-pressed={aiOpen}
                className={[
                  TOOLBAR_AI_ACTION,
                  aiOpen ? TOOLBAR_AI_ACTIVE : "",
                ].join(" ")}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className={TOOLBAR_ACTION_ICON}
                >
                  <path d="M8 1.8 9.35 5.4 12.95 6.75 9.35 8.1 8 11.7 6.65 8.1 3.05 6.75 6.65 5.4z" />
                  <path d="M12.6 10.1l.62 1.65 1.65.62-1.65.62-.62 1.65-.62-1.65-1.65-.62 1.65-.62z" />
                </svg>
                <span className="hidden md:inline">{t("aiPanelTitle")}</span>
              </button>
            )}
          </div>

        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-neutral-100 bg-neutral-50 px-4 py-1.5 text-[11px] text-neutral-500">
          <span>
            {t("toolbarInView")}:{" "}
            <span className="font-medium text-neutral-700">
              {/* In "everyone" mode the layout is not scoped to the focal
                  person, so naming them here reads as a claim that only
                  their relatives are on screen. Name the view instead. */}
              {mode === "everyone"
                ? t("toolbarViewEveryone")
                : focusedPerson
                  ? focusedPerson.name || t("unnamed")
                  : t("noFocused")}
            </span>
          </span>
          <span className="text-neutral-300">·</span>
          <span>
            {t("toolbarPersonsShown", {
              count: layoutState.layout.nodes.size.toLocaleString(),
            })}
          </span>
          <span className="text-neutral-300">·</span>
          <span>
            {t("toolbarGenerationsShown", {
              count: layoutState.layout.genSpan,
            })}
          </span>
          <span className="ml-auto hidden text-neutral-400 md:inline">
            {t("toolbarHint")}
          </span>
        </div>

        {diag ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-neutral-200 bg-neutral-900 px-4 py-1 font-mono text-[10px] text-neutral-300">
            <span className="font-semibold text-neutral-100">V6</span>
            <span>
              {layoutState.layout.edges.length.toLocaleString()} edges · fetch{" "}
              {base.fetchMs.toFixed(0)}ms · index {base.indexMs.toFixed(0)}ms ·
              layout {layoutState.layoutMs.toFixed(0)}ms
            </span>
            <span
              className={
                layoutState.layout.lint.brokenEdges.length > 0 ||
                layoutState.layout.lint.overlappingCards.length > 0
                  ? "text-red-400"
                  : "text-emerald-400"
              }
            >
              lint:{" "}
              {layoutState.layout.lint.brokenEdges.length === 0 &&
              layoutState.layout.lint.overlappingCards.length === 0
                ? "✓ clean"
                : `${layoutState.layout.lint.brokenEdges.length} broken edges, ${layoutState.layout.lint.overlappingCards.length} overlaps`}
            </span>
            {diagStats ? (
              <span
                className={
                  diagStats.nonFinite.length > 0 || diagStats.oob.length > 0
                    ? "text-red-400"
                    : undefined
                }
              >
                bbox(x={layoutState.layout.bbox.x}, y={layoutState.layout.bbox.y}
                , w={layoutState.layout.bbox.w}, h={layoutState.layout.bbox.h})
                · canvas({layoutState.canvasW}×{layoutState.canvasH}) · oob=
                {diagStats.oob.length} · nan={diagStats.nonFinite.length}
              </span>
            ) : null}
            {/* What the last cull produced. `mounted < visible` means
                the mount cap is biting and the centre-priority sort is
                dropping the periphery. Read from refs, so these lag the
                strip by one render — fine for spotting "the cull is
                mounting 8000 cards", not for frame-accurate work. The
                edge layer is UNWINDOWED in diag mode, so `families` is
                the whole tree here on purpose. */}
            <span
              className={
                mountedCardsRef.current < cardCandidatesRef.current
                  ? "text-amber-400"
                  : undefined
              }
            >
              cards: {mountedCardsRef.current.toLocaleString()} mounted /{" "}
              {cardCandidatesRef.current.toLocaleString()} visible · families=
              {(visibleEdges?.familyPaths.length ?? 0).toLocaleString()} · emerg=
              {emergencyCullsRef.current.toLocaleString()}
              {diagVoidTruth !== null ? (
                <span className={diagVoidTruth > 0 ? "text-red-400" : "text-neutral-500"}>
                  {" "}
                  · truth={diagVoidTruth} (
                  {diagVoidTruth > 0 ? "CULL BUG" : "void"})
                </span>
              ) : null}
            </span>
            {/* Which renderer owns the frame, and what the canvas has to
                chew through when it does. `edges=off` means the polyline
                budget was blown and the far view is dots-only. */}
            <span className={canvasMode ? "text-sky-400" : undefined}>
              render: {canvasMode ? "canvas" : "dom"} · dots=
              {(canvasDots?.count ?? 0).toLocaleString()} · canvas-edges=
              {canvasEdges ? canvasEdges.count.toLocaleString() : "off"}
            </span>
          </div>
        ) : null}
      </div>

      <div
        ref={viewportRef}
        data-tree-viewport
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={(e) => {
          // Clicking empty background clears the pinned highlight.
          // Path clicks stopPropagation; card clicks already clear via
          // navigateToFocus, so reaching here means the click missed
          // both — treat as "click on the white wall".
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-line="true"]')) return;
          if (target?.closest('[data-node="true"]')) return;
          setPinnedFamily(null);
          // In canvas mode there are no cards or lines to hit, so every
          // click reaches here; hand it to the canvas hit-tester unless
          // the pointer was dragging.
          if (canvasModeRef.current && !panMovedRef.current) {
            handleCanvasClick(e.clientX, e.clientY);
          }
        }}
        className="relative flex-1 touch-none select-none overflow-hidden bg-neutral-50"
        // No `cursor` here — it's 100% imperative (see `writeCursor`),
        // because a hover-driven change has to take effect immediately,
        // not wait for whatever render happens to come next. A value in
        // this style object would fight that: React would reset it to
        // whatever this expression says on every render, exactly the
        // "React resets inline style" problem `writeTransform` already
        // works around for `transform`.
      >
        {/* Tree canvas. Sits behind the transformed layer so that during
            the one cull tick where both could be live, real cards win —
            the same ordering also makes it double as a skeleton underlay
            during DOM-band gestures (see showGestureUnderlay/TreeCanvas's
            doc comment): shown beneath the DOM cards, never on top.
            Draws itself imperatively — see applyTransform. */}
        <TreeCanvas
          ref={treeCanvasRef}
          active={canvasMode}
          dots={canvasDots}
          edges={canvasEdges}
          focus={canvasFocus}
          readView={readView}
        />
        {/* No explicit width/height on the canvas div. It has no
            background, no border and nothing that sizes against it —
            cards are absolutely positioned, the <svg> below carries its
            own dimensions, `fitToScreen` fits `layout.bbox` rather than
            this box, and the viewport clips. Giving it a size only asked
            the compositor to reserve a layer the size of the whole
            layout, which on a packed 13k tree is millions of pixels
            wide: the browser tiles that, and re-rasterises tiles as the
            transform moves them, which is the blank-tile flicker during
            a fast pan. Sizing it to nothing lets the layer track the
            painted content instead. */}
        <div
          ref={canvasRef}
          data-tree-transform
          style={{
            position: "absolute",
            transformOrigin: "0 0",
            willChange: "transform",
          }}
        >
          <svg
            // Still sized to the whole canvas, deliberately. Shrinking
            // this box to a token 1×1 (and leaning on `overflow:
            // visible` below to paint the rest) would take a
            // multi-million-pixel element out of a `willChange:
            // transform` layer, which is tempting — but every family
            // connector would then be painted OUTSIDE its own SVG
            // viewport, and hover/pin depends on those paths still
            // hit-testing. Since coordinates are normalized to start at
            // (0,0) upstream, nothing currently paints outside this box,
            // so there is no evidence in this codebase that out-of-box
            // hit-testing works — and the far-zoom canvas already
            // removes this layer entirely at the scales where its size
            // hurt. Not worth trading a working feature for.
            width={layoutState.canvasW}
            height={layoutState.canvasH}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              pointerEvents: "none",
              // Default overflow on <svg> is `hidden` per SVG spec — paths
              // drawn at coordinates outside the viewport box get
              // clipped. V3's focal-anchored placement puts focal at x=0
              // and pushes ancestors to NEGATIVE x, which clips entire
              // ancestor families' connectors while leaving the cards
              // (HTML divs, default overflow visible) intact. The 1.16.png
              // pattern (lines visible on lower-right, missing on
              // upper-left) is exactly this. `visible` lets paths render
              // wherever the layout placed them — and hit-testing follows
              // the painted geometry, which is what keeps line hover
              // working outside the box.
              overflow: "visible",
            }}
            shapeRendering="crispEdges"
          >
            {diag
              ? // Per-edge diagnostic rendering: one <path> per RoutedEdge
                // (excluding partner-thin / cross-gen / long-bus-curve, which
                // are already rendered as their own paths below). Each path
                // carries data attrs so DevTools "Inspect" reveals exactly
                // which edge is failing in the "some lines invisible" bug.
                // No hover highlight in diag mode — keeps the inspection
                // signal clean.
                layoutState.layout.edges
                  .filter(
                    (edge) =>
                      edge.kind !== "partner-thin" &&
                      edge.kind !== "cross-gen" &&
                      edge.kind !== "long-bus-curve"
                  )
                  .map((edge, idx) => {
                    const finite = edge.points.every((p) => Number.isFinite(p));
                    return (
                      <path
                        key={`diag-edge-${idx}`}
                        d={edgeToPath(edge)}
                        data-edge-kind={edge.kind}
                        data-family-key={edge.familyKey ?? ""}
                        data-edge-idx={idx}
                        data-points={edge.points.join(",")}
                        data-finite={finite ? "1" : "0"}
                        fill="none"
                        stroke={finite ? "#94a3b8" : "#dc2626"}
                        strokeWidth={1.5 * visibleEdges.strokeScale}
                        strokeOpacity={1}
                        strokeLinecap="butt"
                      />
                    );
                  })
              : visibleEdges.familyPaths.map((fp) => (
                  <FamilyPath
                    key={fp.familyKey}
                    familyKey={fp.familyKey}
                    d={fp.d}
                    isHovered={effectiveHoveredFamily === fp.familyKey}
                    isOther={
                      effectiveHoveredFamily !== null &&
                      effectiveHoveredFamily !== fp.familyKey
                    }
                    strokeScale={visibleEdges.strokeScale}
                    coarsePointer={coarsePointer}
                    onEnter={handleFamilyEnter}
                    onLeave={handleFamilyLeave}
                    onClick={handleFamilyClick}
                  />
                ))}
            {visibleEdges.longBusCurves && (
              <path
                d={visibleEdges.longBusCurves}
                fill="none"
                stroke="#94a3b8"
                strokeWidth={1.5 * visibleEdges.strokeScale}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 1}
                strokeLinecap="butt"
              />
            )}
            {visibleEdges.partnerThin && (
              <path
                d={visibleEdges.partnerThin}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={visibleEdges.strokeScale}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 0.6}
                // Dash pattern is in canvas units too, so it has to
                // scale with the stroke or the dashes collapse into a
                // solid line as you zoom out.
                strokeDasharray={`${3 * visibleEdges.strokeScale} ${3 * visibleEdges.strokeScale}`}
              />
            )}
            {visibleEdges.crossGen && (
              <path
                d={visibleEdges.crossGen}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={visibleEdges.strokeScale}
                strokeOpacity={effectiveHoveredFamily ? 0.18 : 0.5}
                strokeDasharray={`${2 * visibleEdges.strokeScale} ${4 * visibleEdges.strokeScale}`}
              />
            )}
            {visibleEdges.endedPartner && (
              // Ended (divorced) partner edges: double-draw on top of the
              // normal connector — a solid white underlay that visually
              // "erases" the line, then a gray dashed overlay. Rendering
              // only; the underlying edge stays in its family path so
              // hover grouping and layout are untouched.
              <>
                <path
                  d={visibleEdges.endedPartner}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={3 * visibleEdges.strokeScale}
                  strokeOpacity={effectiveHoveredFamily ? 0.18 : 1}
                  strokeLinecap="butt"
                />
                <path
                  d={visibleEdges.endedPartner}
                  fill="none"
                  stroke="#9ca3af"
                  strokeWidth={1.5 * visibleEdges.strokeScale}
                  strokeOpacity={effectiveHoveredFamily ? 0.18 : 1}
                  strokeDasharray={`${4 * visibleEdges.strokeScale} ${3 * visibleEdges.strokeScale}`}
                  strokeLinecap="butt"
                />
                {visibleEdges.endedLabels.map((l, i) => (
                  <text
                    key={`ended-${i}`}
                    x={l.x}
                    y={l.y - 4}
                    textAnchor="middle"
                    fill="#6b7280"
                    fontSize={10}
                    fontWeight={500}
                    opacity={effectiveHoveredFamily ? 0.18 : 1}
                    // Faint white halo keeps the label legible when it
                    // lands on top of the connector line — same styling
                    // as PartnerEdgeLabels.
                    stroke="#ffffff"
                    strokeWidth={3}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    {l.year ? `${t("divorcedAbbr")} ${l.year}` : t("divorcedAbbr")}
                  </text>
                ))}
              </>
            )}
          </svg>

          {cardsView}
        </div>

        <BackTrail trail={trailPeople} onJump={navigateToFocus} />

        {/* Void rescue: the layout can be a genuinely empty patch —
            see the audit in the plan doc — which otherwise looks
            indistinguishable from a render failure (edge lines still
            cross it; no cards do). Always mounted (not conditionally
            rendered) so `transition-opacity` actually animates the
            150ms fade instead of popping in/out with the DOM node. */}
        <div
          role="status"
          aria-hidden={!isVoid}
          className={[
            "absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 rounded-full border border-neutral-200 bg-white/95 px-3 py-1.5 text-[13px] text-neutral-700 shadow-sm backdrop-blur-sm transition-opacity duration-150",
            isVoid ? "opacity-100" : "pointer-events-none opacity-0",
          ].join(" ")}
        >
          <span>{t("treeEmptyView")}</span>
          <button
            type="button"
            tabIndex={isVoid ? 0 : -1}
            onClick={rescueToNearestPerson}
            // Same stopPropagation reasoning as showDetails/ViewportControls
            // below: without it the press starts a pan (setPointerCapture)
            // and the click never reaches this button.
            onPointerDown={(e) => e.stopPropagation()}
            className="rounded-full bg-neutral-900 px-2.5 py-1 text-white transition-colors hover:bg-neutral-700"
          >
            {t("treeEmptyViewAction")}
          </button>
        </div>

        {!drawerOpen && selectedPerson ? (
          <button
            type="button"
            onClick={() => {
              // The two panels share the right-hand slot; whichever the
              // user just asked for is the one that gets it.
              setAiOpen(false);
              setPeekOpen(false);
              setDrawerOpen(true);
            }}
            // Stop the pointerdown from bubbling into the viewport's
            // pan handler, which would call setPointerCapture and
            // redirect pointerup to the canvas — eating the click.
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute right-3 top-3 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-[13px] text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            {t("showDetails")}
          </button>
        ) : null}

        <ViewportControls
          scaleDisplay={scaleDisplay}
          lifted={peekOpen && !drawerOpen && !aiOpen && !!selectedPerson}
          onCenter={centerOnFocus}
          onFit={fitToScreen}
          onZoomOut={() => zoomBy(0.8)}
          onZoomIn={() => zoomBy(1.25)}
          onResetZoom={() => zoomBy(1 / scaleRef.current)}
        />

        {perf ? (
          <div
            ref={perfOverlayRef}
            className="pointer-events-none absolute left-3 top-3 rounded-md border border-neutral-700 bg-neutral-900/90 px-2 py-1 font-mono text-[11px] text-lime-300 shadow-sm"
          >
            p95 …ms
          </div>
        ) : null}
      </div>
      </div>

      {counts ? (
        <MobileViewSettingsSheet
          open={mobileViewOpen}
          onClose={() => setMobileViewOpen(false)}
          mode={mode}
          onMode={setMode}
          counts={counts}
          gensUp={gensUp}
          gensDown={gensDown}
          onGensUp={setGensUp}
          onGensDown={setGensDown}
          gensUpApplies={gensUpApplies}
          gensDownApplies={gensDownApplies}
          showHidden={showHidden}
          onShowHidden={setShowHidden}
          canManagePrivacy={canManagePrivacy}
        />
      ) : null}

      {peekOpen && !drawerOpen && !aiOpen && selectedPerson ? (
        <PersonPeekBar
          person={selectedPerson}
          onDetails={() => {
            setPeekOpen(false);
            setDrawerOpen(true);
          }}
          onClose={() => setPeekOpen(false)}
        />
      ) : null}

      {drawerOpen ? (
        <>
        {/* Phone-only scrim behind the drawer sheet: makes "tap outside
            to put the sheet away" work and signals the canvas is
            covered. Invisible at md+, where the drawer is a static
            sidebar. */}
        <div
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
          aria-hidden
          onClick={closeDrawer}
        />
        <PersonDrawer
          key={canEdit && !share ? "editable" : "read-only"}
          treeId={treeId}
          person={selectedPerson ?? null}
          relations={drawerRelations}
          allPersons={base.payload.persons}
          indexes={base.indexes}
          canManagePrivacy={canManagePrivacy}
          canEdit={canEdit && !share}
          restricted={!!share}
          shareContext={drawerShareContext}
          onFocus={navigateToFocus}
          onCenterPerson={navigateToFocus}
          onClose={closeDrawer}
          onPatchPerson={patchPerson}
          onPatchRelations={patchRelations}
          onPersonCreated={addCreatedPerson}
          onBulkHide={onBulkHide}
          onOpenRecords={canEdit && !share ? openRecordsForPerson : undefined}
          onReviewHint={canEdit && !share ? openRecordsForHint : undefined}
          onOpenReunion={
            // Every role, unlike records' canEdit gate: the portrayal has
            // no tools and writes nothing, so a viewer has as much right
            // to it as an owner. Share links are excluded here, at the
            // mount below, and again at the route — three barriers,
            // because this is the one surface that speaks as a person.
            !share && aiConfigured && treeAi.reunionEnabled
              ? openReunionForPerson
              : undefined
          }
          canColorize={
            !share && canEdit && treeAi.colorizeEnabled && reunionProviders.replicate
          }
          scrollToSection={drawerScrollToSection}
        />
        </>
      ) : null}

      {!share && aiOpen ? (
        <AiChatPanel
          treeId={treeId}
          focusedPersonId={selectedPersonId}
          persons={base.payload.persons}
          canEdit={canEdit}
          onClose={closeAi}
          onPatchPerson={patchPerson}
          onTreeChanged={reloadTree}
          sessionMode={aiSessionMode}
          onSessionModeChange={handleSessionModeChange}
          treeAi={treeAi}
          onTreeAiSaved={handleTreeAiSaved}
          isAdmin={canManagePrivacy}
          configuredProviders={aiConfiguredProviders}
          reunionProviders={reunionProviders}
          onOpenRecords={openRecordsForFocus}
        />
      ) : null}

      {!share && recordsOpen && recordsHintId ? (
        <HintReviewDialog treeId={treeId} hintId={recordsHintId} modeCeiling={treeAi.applyMode}
          initialMode={clampMode(aiSessionMode, treeAi.applyMode)} onClose={closeRecords}
          onApplied={summary => {
            if (summary.failed === 0) { void reloadTree(); setHintsRefreshKey(n => n + 1); }
          }} />
      ) : null}
      {!share && recordsOpen && !recordsHintId ? (
        <RecordsOverlay
          treeId={treeId}
          modeCeiling={treeAi.applyMode}
          availableProviders={treeAi.enabledProviders}
          aiConfigured={aiConfigured}
          focus={recordsFocus ?? null}
          initialMode={clampMode(aiSessionMode, treeAi.applyMode)}
          initialHintId={recordsHintId}
          onClose={closeRecords}
          onTreeChanged={reloadTree}
        />
      ) : null}

      {!share && reunionPerson && reunionEligible(reunionPerson) ? (
        <ReunionOverlay
          treeId={treeId}
          person={reunionPerson}
          voice={treeAi.reunionVoice}
          face={treeAi.reunionFace}
          // Only for the thin state's "find records" hop, and only where
          // records are already reachable — the same canEdit && !share
          // gate the drawer's own records button uses.
          onOpenRecords={canEdit ? openRecordsForPerson : undefined}
          onClose={closeReunion}
        />
      ) : null}
    </div>
  );
}

// ── Backlinks ────────────────────────────────────────────────────────
// Clicking a card (or a relative inside the drawer) swaps the entire
// canvas, so "who was I just looking at?" is easy to lose — the jump
// often starts on the far right of the screen and lands on a tree that
// looks nothing like the one before it. The browser's back button does
// work here, but nothing on the page says so, and it doesn't name the
// person waiting behind it.
//
// So: a quiet line of text, top-left of the canvas, naming the previous
// person and going back there. When the detour ran deeper than one hop,
// the caret opens the rest of the trail, so returning from three levels
// down is one click rather than three.
//
// Deliberately *not* styled like the zoom controls opposite it. This is
// a way back out, not a thing to do — it should be findable when looked
// for and invisible when not, so it stays flat and muted until the
// pointer arrives, and only then borrows the floating-control look
// (white fill, hairline border, shadow) to say "this is clickable".
// The translucent backdrop is the one thing it keeps at rest: cards and
// connector lines pass underneath it, and grey-on-grey text over a card
// is unreadable.
function BackTrail({
  trail,
  onJump,
}: {
  // Oldest first; the person currently in view is not included.
  trail: ReadonlyArray<{ id: string; name: string }>;
  onJump: (personId: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Same dismiss contract as the toolbar's filter dropdown: outside
  // click or Escape.
  useEffect(() => {
    if (!open) return;
    // pointerdown so a scroll-starting touch on phones also closes it.
    const onDown = (e: PointerEvent) => {
      const node = rootRef.current;
      if (node && !node.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const previous = trail[trail.length - 1];
  // Nothing visited yet in this session — no back, no pill.
  if (!previous) return null;
  // Most recent first, so reading down the menu walks backwards in time
  // and the row number is "how many steps back".
  const steps = trail.slice().reverse();

  return (
    <div
      ref={rootRef}
      // Same guard the other floating controls use: keep the press from
      // starting a pan (which would capture the pointer and eat the
      // click) or clearing the pinned family highlight.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="ft-fade-in group absolute left-3 top-3 z-10 text-[12px]"
    >
      <div
        className={`flex items-stretch overflow-hidden rounded-md border transition-colors duration-150 ${
          // Open keeps the raised look so the pill still reads as the
          // menu's anchor while the menu is down.
          open
            ? "border-neutral-200 bg-white shadow-sm"
            : // neutral-50/95 is the canvas colour: invisible over empty
              // canvas, but opaque enough to mask a card that pans
              // underneath — at 60% white the card's own text read
              // straight through this one. Below md the raised look is
              // permanent (max-md: overrides): hover never comes on
              // touch, and a camouflaged back control might as well not
              // exist.
              "border-transparent bg-neutral-50/95 backdrop-blur-[2px] group-hover:border-neutral-200 group-hover:bg-white group-hover:shadow-sm max-md:border-neutral-200 max-md:bg-white max-md:shadow-sm"
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onJump(previous.id);
          }}
          title={t("backToPerson", { name: previous.name })}
          className="flex min-w-0 max-w-[13rem] items-center gap-1 px-2 py-1 text-neutral-500 transition-colors hover:text-neutral-800"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3 w-3 shrink-0 text-neutral-400"
          >
            <path d="M9.5 3 5 8l4.5 5" />
          </svg>
          <span className="shrink-0 text-neutral-400">{t("backTo")}</span>
          <span className="truncate">{previous.name}</span>
        </button>
        {steps.length > 1 ? (
          <>
            {/* Divider earns its ink only once the group is raised —
                a hairline over the bare canvas is just noise. */}
            <span
              aria-hidden="true"
              className={`w-px transition-colors ${open ? "bg-neutral-200" : "bg-transparent group-hover:bg-neutral-200 max-md:bg-neutral-200"}`}
            />
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={t("visitTrailOpen")}
              title={t("visitTrailOpen")}
              className="flex items-center px-1.5 text-neutral-400 transition-colors hover:text-neutral-700"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 10 6"
                fill="currentColor"
                className="h-1 w-2"
              >
                <path d="M0 0h10L5 6z" />
              </svg>
            </button>
          </>
        ) : null}
      </div>

      {open ? (
        <div className="ft-fade-in absolute left-0 top-full z-30 mt-1 w-64 overflow-hidden rounded-md border border-neutral-200 bg-white py-1 shadow-lg">
          <p className="px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
            {t("visitTrailTitle")}
          </p>
          <ul role="menu">
            {steps.map((p, i) => (
              <li key={p.id} role="none">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onJump(p.id);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-neutral-50"
                >
                  <span className="w-3 shrink-0 text-right text-[11px] tabular-nums text-neutral-400">
                    {i + 1}
                  </span>
                  <span className="truncate text-neutral-700">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ── Viewport controls ────────────────────────────────────────────────
// Floats over the canvas — the map-app convention — instead of
// competing for width in the toolbar, where the whole row wrapped on a
// ~1300px laptop screen.
//
// One segmented control, not three slabs. All four buttons answer the
// same question ("I've lost my place"), so they read as one cluster
// with a single border and a single shadow instead of three competing
// ones.
//
// The two actions are spelled out. A crosshair and a corner-bracket
// frame were tried here and read as decoration: neither one says
// "centre on this person" or "fit the whole tree" to someone who hasn't
// already learned the icon, and a tooltip only helps a reader who
// suspected there was something to hover. The words cost width — this
// is the widest thing floating over the canvas — but width is the
// cheaper price. Only the zoom stepper stays glyph-only, where − and +
// are unambiguous.
function ViewportControls({
  scaleDisplay,
  lifted,
  onCenter,
  onFit,
  onZoomIn,
  onZoomOut,
  onResetZoom,
}: {
  scaleDisplay: number;
  /** The phone peek bar is showing — sit above it instead of under it. */
  lifted: boolean;
  onCenter: () => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
}) {
  const t = useT();
  return (
    <div
      // stopPropagation keeps a button press from starting a pan or
      // clearing the pinned family highlight.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      // h-11 below md for touch; the bottom offset folds in the home
      // indicator inset, and jumps over the peek bar when it's visible.
      className={`absolute right-4 flex h-11 items-stretch overflow-hidden rounded-lg border border-neutral-200 bg-white/90 text-[12px] shadow-sm backdrop-blur-sm md:h-8 ${
        lifted
          ? "bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-4"
          : "bottom-[max(1rem,env(safe-area-inset-bottom))] md:bottom-4"
      }`}
    >
      <ViewportTextButton onClick={onCenter} title={t("toolbarCenterTitle")}>
        {t("toolbarCenter")}
      </ViewportTextButton>

      {/* Every seam gets a hairline, inset so it separates without
          drawing a full-height line through the control. The two word
          segments need it most: side by side and undivided, "Centreren
          Passend maken" reads as one run of text rather than as two
          buttons. */}
      <ViewportSeam />
      <ViewportTextButton onClick={onFit} title={t("toolbarFitTitle")}>
        {t("toolbarFit")}
      </ViewportTextButton>

      <ViewportSeam />

      <ViewportButton onClick={onZoomOut} label={t("zoomOut")}>
        <path d="M3.6 8h8.8" />
      </ViewportButton>
      {/* The readout is also the reset: clicking it goes back to 100%,
          which is otherwise only reachable by nudging the stepper until
          it happens to land there. */}
      <button
        type="button"
        onClick={onResetZoom}
        title={t("zoomResetTitle")}
        className="w-11 shrink-0 text-center tabular-nums text-neutral-500 transition-colors hover:bg-neutral-50 hover:text-neutral-800"
      >
        {scaleDisplay}%
      </button>
      <ViewportButton onClick={onZoomIn} label={t("zoomIn")}>
        <path d="M8 3.6v8.8M3.6 8h8.8" />
      </ViewportButton>
    </div>
  );
}

function ViewportSeam() {
  return <span aria-hidden="true" className="my-1.5 w-px shrink-0 bg-neutral-200" />;
}

// Shared by both segment shapes so a hover in the middle of the control
// doesn't look different from a hover at either end.
const viewportSegmentCls =
  "flex shrink-0 items-center justify-center text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900";

// A segment that says what it does. The visible word is the accessible
// name, so there's no aria-label to keep in sync with it; `title` is the
// longer sentence, which is a bonus for whoever hovers rather than the
// only way to find out what the button is.
function ViewportTextButton({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`${viewportSegmentCls} whitespace-nowrap px-2.5`}
    >
      {children}
    </button>
  );
}

// An icon segment, used only for − and +. `label` is the accessible
// name, since the glyph carries none.
function ViewportButton({
  onClick,
  label,
  title,
  children,
}: {
  onClick: () => void;
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      className={`${viewportSegmentCls} w-8`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
      >
        {children}
      </svg>
    </button>
  );
}

// Hairline separator between toolbar control groups. Replaces the literal
// "|" characters, which sat on the text baseline and made the bar read
// like a log line.
function ToolbarDivider() {
  return <span aria-hidden="true" className="h-5 w-px bg-neutral-200" />;
}

// One generation-depth control: label, slider, live value, and an (i)
// explaining what it changes.
function GenerationSlider({
  label,
  tip,
  infoLabel,
  min,
  max,
  value,
  disabled,
  onChange,
}: {
  label: string;
  tip: string;
  infoLabel: string;
  min: number;
  max: number;
  value: number;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <label className="flex items-center gap-1.5">
        <span className="text-neutral-500">{label}</span>
        <input
          type="range"
          min={min}
          max={max}
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-20 accent-blue-600 disabled:cursor-not-allowed"
        />
        <span className="w-4 text-right font-medium tabular-nums text-neutral-800">
          {value}
        </span>
      </label>
      <InfoButton ariaLabel={infoLabel} text={tip} side="bottom" />
    </span>
  );
}

// Single row in the custom filter dropdown. The label is the click
// target that selects the mode; the trailing (i) reveals the option's
// description on hover/focus without dismissing the menu. Tooltip
// renders to the right of the menu so it doesn't overlap other rows.
function FilterOptionRow({
  label,
  count,
  description,
  infoLabel,
  active,
  onSelect,
}: {
  label: string;
  count: number | null;
  description: string;
  infoLabel: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <li className="relative flex items-center gap-2 px-3 py-1.5 hover:bg-neutral-50">
      <button
        type="button"
        onClick={onSelect}
        className={`flex-1 truncate text-left text-[13px] ${active ? "font-semibold text-blue-600" : "text-neutral-700"}`}
      >
        {label}
        {count != null ? (
          <span className="ml-1 text-neutral-500">
            · {count.toLocaleString()}
          </span>
        ) : null}
      </button>
      <InfoButton text={description} ariaLabel={infoLabel} side="right" />
    </li>
  );
}

// Small (i) circle that shows a tooltip on hover or focus. Tooltip
// uses position:fixed with viewport-aware clamping so it never clips
// at screen edges, and matches the toolbar's white/neutral palette
// so it looks native rather than a default browser hint. The existing
// InfoTip in this dir stays in use by the framework viewer's dark
// sidebar; this is the light-bg variant.
const TOOLTIP_W = 280;
const VIEWPORT_MARGIN = 12;

function InfoButton({
  text,
  ariaLabel,
  side = "bottom",
}: {
  text: string;
  ariaLabel: string;
  side?: "right" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  // Measure on open so we can clamp inside the viewport. Re-measures
  // on every open (handles toolbar reflow, scroll, etc.) without the
  // weight of an active resize listener.
  const handleOpen = () => {
    const el = anchorRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left: number;
      let top: number;
      if (side === "right") {
        left = r.right + 8;
        top = r.top + r.height / 2;
        // Vertical center-anchor — tooltip extends up & down from
        // its top point. Clamp the top so a tall tooltip near the
        // bottom edge slides up.
        top = Math.max(
          VIEWPORT_MARGIN + 60,
          Math.min(top, vh - VIEWPORT_MARGIN - 60)
        );
      } else {
        const desiredLeft = r.left + r.width / 2 - TOOLTIP_W / 2;
        left = Math.min(
          Math.max(VIEWPORT_MARGIN, desiredLeft),
          vw - TOOLTIP_W - VIEWPORT_MARGIN
        );
        top = r.bottom + 8;
      }
      setPos({ left, top });
    }
    setOpen(true);
  };
  const handleClose = () => setOpen(false);

  // For side="right" the tooltip is anchored at its vertical centre,
  // so use translate(-50%) to centre it on the icon.
  const tooltipStyle: React.CSSProperties = pos
    ? {
        position: "fixed",
        left: pos.left,
        top: pos.top,
        width: TOOLTIP_W,
        transform: side === "right" ? "translateY(-50%)" : undefined,
      }
    : { display: "none" };

  return (
    <span className="relative inline-flex shrink-0">
      <button
        ref={anchorRef}
        type="button"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-expanded={open}
        onMouseEnter={handleOpen}
        onMouseLeave={handleClose}
        onFocus={handleOpen}
        onBlur={handleClose}
        // Tap-to-toggle for touch, where mouseenter never fires and
        // focus-on-tap dismissal is unreliable. Harmless with a mouse:
        // hover has usually opened it already, and a deliberate click
        // pins it open until blur.
        onClick={() => (open ? handleClose() : handleOpen())}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-neutral-400 text-[10px] font-semibold text-neutral-500 transition-colors hover:border-neutral-700 hover:bg-neutral-100 hover:text-neutral-800"
      >
        i
      </button>
      {open ? (
        <span
          role="tooltip"
          style={tooltipStyle}
          className="pointer-events-none z-50 rounded-md border border-neutral-200 bg-white px-3 py-2 text-xs leading-relaxed text-neutral-700 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5"
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}

// Phone-only sheet behind the toolbar's filter button: the view modes,
// generation sliders and show-hidden toggle, each with its explanation
// rendered inline — on desktop those explanations exist only inside the
// (i) hover tooltips, which touch can't reach.
function MobileViewSettingsSheet({
  open,
  onClose,
  mode,
  onMode,
  counts,
  gensUp,
  gensDown,
  onGensUp,
  onGensDown,
  gensUpApplies,
  gensDownApplies,
  showHidden,
  onShowHidden,
  canManagePrivacy,
}: {
  open: boolean;
  onClose: () => void;
  mode: FilterMode;
  onMode: (m: FilterMode) => void;
  counts: {
    everyone: number;
    extended: number;
    strictLineage: number;
    branch: number;
  };
  gensUp: number;
  gensDown: number;
  onGensUp: (n: number) => void;
  onGensDown: (n: number) => void;
  gensUpApplies: boolean;
  gensDownApplies: boolean;
  showHidden: boolean;
  onShowHidden: (v: boolean) => void;
  canManagePrivacy: boolean;
}) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} labelledBy="mobile-view-title">
      <div className="p-4 text-sm">
        <div id="mobile-view-title" className="mb-3 text-base font-semibold">
          {t("toolbarViewLabel")}
        </div>
        <div
          className="space-y-1.5"
          role="listbox"
          aria-label={t("toolbarViewLabel")}
        >
          {FILTER_OPTIONS.map((opt) => {
            const count =
              opt.value === "production"
                ? null
                : opt.value === "extended"
                  ? counts.extended
                  : opt.value === "strict-lineage"
                    ? counts.strictLineage
                    : opt.value === "branch"
                      ? counts.branch
                      : counts.everyone;
            const label = t(opt.labelKey);
            const active = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onMode(opt.value)}
                className={`w-full rounded-md border px-3 py-2.5 text-left transition-colors ${
                  active
                    ? "border-blue-500 bg-blue-50"
                    : "border-neutral-200 hover:bg-neutral-50"
                }`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-neutral-900">{label}</span>
                  {count != null ? (
                    <span className="shrink-0 text-xs tabular-nums text-neutral-500">
                      {count.toLocaleString()}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-neutral-500">
                  {t(opt.descriptionKey)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 space-y-4">
          <MobileGenerationRow
            label={t("toolbarAncestors")}
            tip={t("toolbarAncestorsTip")}
            min={GENS_UP_MIN}
            max={GENS_UP_MAX}
            value={gensUp}
            disabled={!gensUpApplies}
            onChange={onGensUp}
          />
          <MobileGenerationRow
            label={t("toolbarDescendants")}
            tip={t("toolbarDescendantsTip")}
            min={GENS_DOWN_MIN}
            max={GENS_DOWN_MAX}
            value={gensDown}
            disabled={!gensDownApplies}
            onChange={onGensDown}
          />
          {!gensUpApplies || !gensDownApplies ? (
            <p className="text-xs leading-snug text-neutral-500">
              {t("toolbarGenerationsFixed")}
            </p>
          ) : null}
        </div>

        {canManagePrivacy ? (
          <div className="mt-5 border-t border-neutral-100 pt-4">
            <label className="flex items-center justify-between gap-3">
              <span className="font-medium text-neutral-900">
                {t("toolbarShowHidden")}
              </span>
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => onShowHidden(e.target.checked)}
                className="h-5 w-5 accent-blue-600"
              />
            </label>
            <p className="mt-1 text-xs leading-snug text-neutral-500">
              {t("toolbarShowHiddenTip")}
            </p>
          </div>
        ) : null}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 h-11 w-full rounded-md bg-neutral-900 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
        >
          {t("shareBranchClose")}
        </button>
      </div>
    </Dialog>
  );
}

function MobileGenerationRow({
  label,
  tip,
  min,
  max,
  value,
  disabled,
  onChange,
}: {
  label: string;
  tip: string;
  min: number;
  max: number;
  value: number;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  return (
    <div className={disabled ? "opacity-40" : ""}>
      <label className="block">
        <span className="flex items-baseline justify-between">
          <span className="font-medium text-neutral-900">{label}</span>
          <span className="tabular-nums text-neutral-700">{value}</span>
        </span>
        <input
          type="range"
          min={min}
          max={max}
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
          className="mt-1 h-11 w-full accent-blue-600 disabled:cursor-not-allowed"
        />
      </label>
      <p className="text-xs leading-snug text-neutral-500">{tip}</p>
    </div>
  );
}
