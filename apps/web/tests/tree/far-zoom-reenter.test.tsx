// @vitest-environment jsdom
//
// Regression coverage for the V6 tree viewer's render-band handover.
//
// History: originally written for "everyone mode → zoom out (far
// canvas) → pan somewhere else → zoom back in → all cards gone, only
// lines visible" — a DOM low-detail band (zoom 0.15–0.40) that painted
// an invisible ~1.15:1-contrast body. That band no longer exists: below
// LOW_DETAIL_EXIT_SCALE (0.40) TreeCanvas now owns every zoom level,
// drawing dots below FAR_SCALE (0.15) and "minicards" — a body blended
// toward the full-detail colour via `mixOklab`, a leading stripe, a
// border — from there up. The DOM layer's only render mode is the full
// PersonCard, mounted only above LOW_DETAIL_EXIT_SCALE. One handover
// instead of two, so there is only one boundary left to regress on.
//
// These tests mount the REAL FamilyTreeViewerV6 in jsdom (worker
// disabled, so layout runs on the main-thread fallback) and replay two
// gesture shapes from the original investigation to guard against a
// state-machine bug at that boundary (a stale `canvasModeRef` after a
// far-pan-then-zoom-in leaving the DOM layer never remounting), plus
// direct assertions on which layer owns the frame at each side of the
// boundary, plus unit coverage for the pure hysteresis step itself.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, fireEvent, cleanup, screen } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { nextBand } from "@/components/tree/FamilyTreeViewerV6";
import { LOW_DETAIL_SCALE, LOW_DETAIL_EXIT_SCALE } from "@/components/tree/TreeCanvas";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("view=everyone"),
}));
vi.mock("next/dynamic", () => ({
  default: () => {
    const Noop = () => null;
    return Noop;
  },
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
  useLocale: () => ({ locale: "en", setLocale: () => {} }),
}));
vi.mock("@/lib/tree/cache", () => ({
  loadTreePayload: async () => null,
  saveTreePayload: async () => {},
  schedulePayloadWrite: () => {},
}));

function mkPerson(id: string, gender: "M" | "V" | "X"): TreePerson {
  return {
    id,
    name: id,
    gender,
    nickname: "",
    firstName: id,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

// A small focal cone plus 200 disconnected 4-person families. Enough
// people that "everyone" mode packs to a fit well under FAR_SCALE
// (~7%), so a plain fit-to-screen already engages the far canvas.
function buildPayload(): TreePayload {
  const persons: TreePerson[] = [];
  const relations: TreePayload["relations"] = [];
  const rel = (
    p1: string,
    p2: string,
    kind: number
  ): TreePayload["relations"][number] =>
    [p1, p2, kind, null, null, null, null, null] as never;

  persons.push(mkPerson("FA", "M"), mkPerson("P1", "M"), mkPerson("P2", "V"));
  relations.push(rel("P1", "P2", 1));
  relations.push(rel("FA", "P1", 3), rel("FA", "P2", 3));

  for (let i = 0; i < 200; i++) {
    const a = `F${i}A`;
    const b = `F${i}B`;
    const c = `F${i}C`;
    const d = `F${i}D`;
    persons.push(
      mkPerson(a, "M"),
      mkPerson(b, "V"),
      mkPerson(c, "M"),
      mkPerson(d, "V")
    );
    relations.push(rel(a, b, 1));
    relations.push(rel(c, a, 3), rel(c, b, 3));
    relations.push(rel(d, a, 3), rel(d, b, 3));
  }
  return { persons, relations } as TreePayload;
}

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const RECT = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 1600,
  bottom: 900,
  width: 1600,
  height: 900,
  toJSON() {},
} as DOMRect;

const cardCount = () => document.querySelectorAll('[data-node="true"]').length;
// TreeCanvas's own <canvas> — `aria-hidden="true"` and `visibility:
// active ? "visible" : "hidden"` are set directly from its `active`
// prop (see components/tree/TreeCanvas.tsx), so this is a direct read
// of which renderer currently owns the frame.
const canvasVisible = (): boolean => {
  const el = vp.querySelector("canvas") as HTMLCanvasElement | null;
  return el?.style.visibility === "visible";
};
// The void-rescue chip (see tests/tree/void-rescue.test.tsx for
// dedicated coverage). Relevant here too: a real "everyone"-mode pack
// of 800+ people has genuine gaps between packed families — the whole
// finding this session's investigation started from — so a pan+zoom
// gesture landing in one is an expected, non-buggy outcome, not a
// failure of the re-entry mechanism these tests actually target.
const voidChipShowing = (): boolean =>
  screen.getByRole("status", { hidden: true }).getAttribute("aria-hidden") ===
  "false";
const zoomPct = (): number => {
  const m = document.body.textContent?.match(/(\d+)%/);
  return m ? Number(m[1]) : NaN;
};

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

let vp: HTMLElement;

async function mount() {
  const { FamilyTreeViewerV6 } = await import(
    "@/components/tree/FamilyTreeViewerV6"
  );
  const { container } = render(
    <FamilyTreeViewerV6 treeId="t1" focusedId="FA" />
  );
  await tick(50);
  await tick(50);
  await tick(600);
  vp = container.querySelector(".touch-none") as HTMLElement;
  expect(vp).toBeTruthy();
  return container;
}

const wheelIn = (dy: number, x = 800, y = 450) =>
  fireEvent.wheel(vp, {
    deltaY: dy,
    deltaMode: 0,
    ctrlKey: true,
    clientX: x,
    clientY: y,
  });

async function dragPan(
  from: [number, number],
  to: [number, number],
  stepMs: number
) {
  fireEvent.pointerDown(vp, {
    pointerId: 1,
    clientX: from[0],
    clientY: from[1],
  });
  const steps = 6;
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    fireEvent.pointerMove(vp, { pointerId: 1, clientX: x, clientY: y });
    await tick(stepMs);
  }
  fireEvent.pointerUp(vp, { pointerId: 1, clientX: to[0], clientY: to[1] });
}

// Zoom in (or out) with repeated ctrl+wheel pinches until the toolbar
// readout reaches `target`, settling briefly between each notch. Capped
// so a regression in the zoom math fails the test instead of hanging.
async function zoomTo(target: number, dy: number, settleMs = 40) {
  for (let i = 0; i < 80; i++) {
    if (zoomPct() >= target) break;
    wheelIn(dy);
    await tick(settleMs);
  }
  await tick(600);
}

describe("far-zoom re-entry", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", RO);
    vi.stubGlobal("Worker", undefined);
    HTMLElement.prototype.getBoundingClientRect = () => RECT;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
    (Element.prototype as any).scrollIntoView = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ payload: buildPayload(), version: "v1" }),
      }))
    );
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
        "Date",
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("re-mounts cards after a far pan followed by a zoom-in", async () => {
    await mount();

    await dragPan([800, 450], [400, 210], 40);
    await tick(400);

    // zoomTo (not a fixed wheel-notch count) so this keeps guaranteeing
    // a crossing of the DOM handover regardless of the exact per-notch
    // scale factor — the boundary moved from 18% to 40% in this rewrite,
    // and a fixed count tuned to the old boundary would silently stop
    // proving anything once it landed short of the new one.
    await zoomTo(45, -120, 180);
    await tick(600);

    expect(zoomPct()).toBeGreaterThanOrEqual(40);
    // canvasVisible()===false is what actually proves the band-transition
    // state machine isn't stuck (the bug this test guards against): a
    // stale canvasModeRef would leave the canvas active and cardsView
    // returning null regardless of scale. Real content OR the void
    // chip are the two legitimate outcomes of landing at an arbitrary
    // point in an "everyone"-mode pack — see `voidChipShowing`.
    expect(cardCount() > 0 || voidChipShowing()).toBe(true);
    expect(canvasVisible()).toBe(false);
  }, 30000);

  it("re-mounts cards when a zoom-in happens mid pan-inertia fling", async () => {
    await mount();

    await dragPan([1300, 700], [200, 150], 16); // fast drag → fling on release
    await tick(48); // inertia running

    await zoomTo(45, -120, 16); // same tight cadence as the original manual loop
    await tick(800);

    expect(zoomPct()).toBeGreaterThanOrEqual(40);
    expect(cardCount() > 0 || voidChipShowing()).toBe(true);
    expect(canvasVisible()).toBe(false);
  }, 30000);

  it("TreeCanvas owns the frame below the DOM handover, PersonCards own it above", async () => {
    await mount();

    // Comfortably inside the canvas band (0–40%, minicards from 15% up)
    // — the DOM layer must mount nothing at all, not a thinned-out set.
    await zoomTo(25, -10);
    expect(zoomPct()).toBeGreaterThanOrEqual(15);
    expect(zoomPct()).toBeLessThan(40);
    expect(canvasVisible()).toBe(true);
    expect(cardCount()).toBe(0);

    // Past LOW_DETAIL_EXIT_SCALE: real PersonCards, canvas hidden.
    await zoomTo(45, -10);
    expect(zoomPct()).toBeGreaterThanOrEqual(40);
    expect(canvasVisible()).toBe(false);
    expect(cardCount()).toBeGreaterThan(0);
  }, 30000);
});

describe("nextBand", () => {
  // Pure hysteresis step — see the extended rationale on the export
  // itself. Exercised directly rather than only through the mounted
  // component above so the boundary behavior is provable without a
  // full jsdom render cycle.
  it("enters the canvas band once scale drops below LOW_DETAIL_SCALE", () => {
    expect(nextBand(false, LOW_DETAIL_SCALE - 0.001)).toBe(true);
    expect(nextBand(false, LOW_DETAIL_SCALE)).toBe(false);
    expect(nextBand(false, LOW_DETAIL_SCALE + 0.001)).toBe(false);
  });

  it("does not exit the canvas band just past LOW_DETAIL_SCALE — only past LOW_DETAIL_EXIT_SCALE", () => {
    expect(nextBand(true, LOW_DETAIL_SCALE + 0.001)).toBe(true);
    expect(nextBand(true, LOW_DETAIL_EXIT_SCALE - 0.001)).toBe(true);
    expect(nextBand(true, LOW_DETAIL_EXIT_SCALE)).toBe(false);
  });

  it("does not re-enter the DOM band just below LOW_DETAIL_EXIT_SCALE — only below LOW_DETAIL_SCALE", () => {
    expect(nextBand(false, LOW_DETAIL_EXIT_SCALE - 0.001)).toBe(false);
    expect(nextBand(false, LOW_DETAIL_SCALE + 0.001)).toBe(false);
    expect(nextBand(false, LOW_DETAIL_SCALE - 0.001)).toBe(true);
  });

  it("a scale hovering inside the band never flips on repeated calls (the flicker this hysteresis prevents)", () => {
    const midBand = (LOW_DETAIL_SCALE + LOW_DETAIL_EXIT_SCALE) / 2;
    let inCanvas = true;
    for (let i = 0; i < 20; i++) inCanvas = nextBand(inCanvas, midBand);
    expect(inCanvas).toBe(true);
    let inDom = false;
    for (let i = 0; i < 20; i++) inDom = nextBand(inDom, midBand);
    expect(inDom).toBe(false);
  });
});
