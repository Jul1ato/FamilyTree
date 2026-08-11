// @vitest-environment jsdom
//
// Integration coverage for the skeleton-underlay + emergency-cull fix
// (card pop-in on very fast drags). These mount the REAL
// FamilyTreeViewerV6 in jsdom (worker disabled, main-thread layout
// fallback) — see tests/tree/far-zoom-reenter.test.tsx for the harness
// pattern this reuses.
//
// Scope: showGestureUnderlay's call sites only fire on a REAL drag, never
// a plain click (see its own comment in FamilyTreeViewerV6.tsx — a click
// causing skeletons to flash in would be worse than the pop-in it's
// meant to hide), and the emergency cull (viewport-cull.ts's
// runwayPx/shouldEmergencyCull) can pull a cull tick forward well inside
// the normal 160ms gesture-cull throttle. Pure math for both mechanisms
// is covered in tests/tree/viewport-cull.test.ts and
// components/tree/__tests__/tree-canvas-underlay.test.tsx; this file
// proves the two are actually wired together end to end.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";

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

// Same shape as far-zoom-reenter's fixture: a focal cone plus many small
// disconnected families, spread wide enough that a large screen-px pan at
// DOM-band scale crosses into genuinely different territory.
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

// TreeCanvas's own <canvas> — visibility is the single-writer property
// setUnderlay/writeVisibility control (see TreeCanvas.tsx). True means
// either this canvas owns the frame (active) or the underlay is showing.
const canvasVisible = (): boolean => {
  const el = vp.querySelector("canvas") as HTMLCanvasElement | null;
  return el?.style.visibility === "visible";
};
const zoomPct = (): number => {
  const m = document.body.textContent?.match(/(\d+)%/);
  return m ? Number(m[1]) : NaN;
};
const emergCount = (): number => {
  const m = document.body.textContent?.match(/emerg=(\d+)/);
  return m ? Number(m[1]) : 0;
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

// Same capped-loop shape as far-zoom-reenter's zoomTo: repeated ctrl+wheel
// pinches until the toolbar readout reaches `target`.
async function zoomTo(target: number, dy: number, settleMs = 40) {
  for (let i = 0; i < 80; i++) {
    if (zoomPct() >= target) break;
    wheelIn(dy);
    await tick(settleMs);
  }
  await tick(600);
}

describe("skeleton underlay + emergency cull during DOM-band gestures", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/?diag=1");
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
    window.history.pushState({}, "", "/");
  });

  it("shows the underlay once a DOM-band drag passes the 5px threshold, hides it again on settle", async () => {
    await mount();
    await zoomTo(60, -120);
    expect(zoomPct()).toBeGreaterThanOrEqual(40); // DOM band: canvas isn't `active`
    expect(canvasVisible()).toBe(false);

    fireEvent.pointerDown(vp, { pointerId: 1, clientX: 800, clientY: 450 });
    // A press with no motion yet must not show anything.
    expect(canvasVisible()).toBe(false);

    fireEvent.pointerMove(vp, { pointerId: 1, clientX: 770, clientY: 450 });
    expect(canvasVisible()).toBe(true);

    fireEvent.pointerUp(vp, { pointerId: 1, clientX: 770, clientY: 450 });
    expect(canvasVisible()).toBe(false);
  }, 30000);

  it("a plain click (no motion past the threshold) never shows the underlay", async () => {
    await mount();
    await zoomTo(60, -120);
    expect(canvasVisible()).toBe(false);

    fireEvent.pointerDown(vp, { pointerId: 1, clientX: 800, clientY: 450 });
    fireEvent.pointerMove(vp, { pointerId: 1, clientX: 802, clientY: 451 }); // 3px, under the 5px threshold
    expect(canvasVisible()).toBe(false);
    fireEvent.pointerUp(vp, { pointerId: 1, clientX: 802, clientY: 451 });
    expect(canvasVisible()).toBe(false);
  }, 30000);

  it("an emergency cull fires well inside the 160ms gesture-cull throttle on a fast, large drag", async () => {
    await mount();
    await zoomTo(60, -120);
    expect(canvasVisible()).toBe(false);
    expect(emergCount()).toBe(0);

    fireEvent.pointerDown(vp, { pointerId: 1, clientX: 800, clientY: 450 });
    // Let the velocity baseline age past EMERGENCY_MIN_SAMPLE_MS (24ms)
    // before the first move, same as a real hand accelerating into a
    // flick — nothing is scheduled in this window, so this just advances
    // the (faked) clock.
    await tick(30);
    // One large move: far more screen distance than the 200px base
    // margin could ever cover, so runway goes deeply negative.
    fireEvent.pointerMove(vp, { pointerId: 1, clientX: 200, clientY: 450 });

    // Only 30ms of fake time has elapsed in total — nowhere near the
    // 160ms throttle — yet the emergency path must already have bumped
    // the cull.
    expect(emergCount()).toBeGreaterThan(0);

    fireEvent.pointerUp(vp, { pointerId: 1, clientX: 200, clientY: 450 });
  }, 30000);
});
