// @vitest-environment jsdom
//
// Regression coverage for: "everyone mode → zoom out (far canvas) → pan
// somewhere else → zoom back in → all cards gone, only lines visible."
//
// Root cause: the DOM low-detail band (zoom 0.15–0.40, between the far
// canvas and full PersonCards) painted a pale gender-tinted body
// (#e6edf6/#f5e3e9/#ece9e5) on the #fafafa page background — a WCAG
// contrast of ~1.15:1, i.e. invisible — while the zoom-compensated SVG
// connector lines and, below the canvas handover, the far canvas's
// saturated dots both remained clearly visible. Crossing back up over
// the handover therefore looked exactly like the report: cards vanish,
// only lines are left.
//
// These tests mount the REAL FamilyTreeViewerV6 in jsdom (worker
// disabled, so layout runs on the main-thread fallback) and replay two
// gesture shapes that were used during the investigation to rule out a
// state-machine bug (cards were always mounted — the defect was paint
// contrast, not state), plus a direct assertion on the palette-handover
// CSS variables the fix introduces.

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
const lowDetailCount = () =>
  document.querySelectorAll('[data-node="true"][role="button"]').length;
const fullDetailCount = () =>
  document.querySelectorAll('[data-node="true"]:not([role="button"])').length;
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

    for (let i = 0; i < 6; i++) {
      wheelIn(-120);
      await tick(180);
    }
    await tick(600);

    expect(cardCount()).toBeGreaterThan(0);
  }, 30000);

  it("re-mounts cards when a zoom-in happens mid pan-inertia fling", async () => {
    await mount();

    await dragPan([1300, 700], [200, 150], 16); // fast drag → fling on release
    await tick(48); // inertia running

    for (let i = 0; i < 20; i++) {
      wheelIn(-120);
      await tick(16);
    }
    await tick(800);

    expect(cardCount()).toBeGreaterThan(0);
  }, 30000);

  it("blends the low-detail card body toward the far-canvas dot hue, then fades it out by the full-card threshold", async () => {
    const container = await mount();
    const canvasDiv = vp.querySelector("svg")!.parentElement as HTMLElement;

    // Deep in the low-detail band (15–40%): body should read mostly as
    // the far-canvas dot colour, not the old pale ghost.
    await zoomTo(22, -10);
    expect(zoomPct()).toBeGreaterThanOrEqual(15);
    expect(zoomPct()).toBeLessThan(40);
    const midBand = canvasDiv.style.getPropertyValue("--ld-body-m");
    expect(midBand).toContain("color-mix(in oklab, #6b87a8");
    const midPct = Number(midBand.match(/(\d+)%/)?.[1] ?? NaN);
    expect(midPct).toBeGreaterThanOrEqual(50);
    const midRing = parseFloat(canvasDiv.style.getPropertyValue("--ld-ring"));
    expect(midRing).toBeGreaterThanOrEqual(3);

    // Past the full-card handover: the blend should have faded back
    // toward the pale body, and real PersonCards should now be mounted
    // instead of LowDetailCard rects.
    await zoomTo(45, -10);
    expect(zoomPct()).toBeGreaterThanOrEqual(40);
    const highBand = canvasDiv.style.getPropertyValue("--ld-body-m");
    const highPct = Number(highBand.match(/(\d+)%/)?.[1] ?? NaN);
    expect(highPct).toBeLessThanOrEqual(15);
    expect(fullDetailCount()).toBeGreaterThan(0);
    expect(lowDetailCount()).toBe(0);

    expect(container).toBeTruthy();
  }, 30000);
});
