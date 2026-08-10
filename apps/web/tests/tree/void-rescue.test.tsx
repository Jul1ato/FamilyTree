// @vitest-environment jsdom
//
// Regression/feature coverage for the void-rescue chip (plan Step 4):
// the layout can be a genuinely empty patch of canvas — confirmed by
// the investigation's audit script against the real production tree —
// which otherwise looks indistinguishable from a render failure: edge
// lines can still cross it, but no cards do, and there was previously
// no way back short of manually fitting to screen again.
//
// Mounts the REAL FamilyTreeViewerV6 in jsdom (worker disabled, main-
// thread layout fallback), pans far past the laid-out bbox, and checks
// the settle-time emptiness check (`viewportIsEmpty` in
// FamilyTreeViewerV6.tsx) surfaces the chip — then clicks its action
// and checks real cards come back.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, fireEvent, cleanup, screen } from "@testing-library/react";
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

// A small, tightly-clustered pedigree — FOCAL, two parents, four
// grandparents. Deliberately small (unlike far-zoom-reenter's 800+
// person "everyone" payload) so its laid-out bbox is compact and a
// single large drag reliably lands well outside it, no packing shelf
// involved.
function buildPayload(): TreePayload {
  const persons: TreePerson[] = [];
  const relations: TreePayload["relations"] = [];
  const rel = (
    p1: string,
    p2: string,
    kind: number
  ): TreePayload["relations"][number] =>
    [p1, p2, kind, null, null, null, null, null] as never;

  persons.push(mkPerson("FOCAL", "M"), mkPerson("DAD", "M"), mkPerson("MOM", "V"));
  relations.push(rel("DAD", "MOM", 1));
  relations.push(rel("FOCAL", "DAD", 3), rel("FOCAL", "MOM", 3));
  for (const [gf, gm, child] of [
    ["PGF", "PGM", "DAD"],
    ["MGF", "MGM", "MOM"],
  ] as const) {
    persons.push(mkPerson(gf, "M"), mkPerson(gm, "V"));
    relations.push(rel(gf, gm, 1));
    relations.push(rel(child, gf, 3), rel(child, gm, 3));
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
    <FamilyTreeViewerV6 treeId="t1" focusedId="FOCAL" />
  );
  await tick(50);
  await tick(50);
  await tick(600);
  vp = container.querySelector(".touch-none") as HTMLElement;
  expect(vp).toBeTruthy();
  return container;
}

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
  // Hold at the final position before releasing: onPointerUp derives
  // fling velocity from the last ~100ms of samples, and a fast/huge
  // drag (this test's whole point) would otherwise hand off to
  // pan-inertia on release — which keeps calling applyTransform (and
  // therefore clearing `isVoid`) for as long as it takes to decay,
  // potentially past this test's settle window. A stationary tail
  // reads as ~0 velocity, so release settles immediately instead.
  for (let i = 0; i < 3; i++) {
    fireEvent.pointerMove(vp, { pointerId: 1, clientX: to[0], clientY: to[1] });
    await tick(40);
  }
  fireEvent.pointerUp(vp, { pointerId: 1, clientX: to[0], clientY: to[1] });
}

describe("void rescue chip", () => {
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

  it("stays hidden over real content, appears once panned into empty canvas, and rescues back to real cards on click", async () => {
    await mount();

    // Freshly fit-to-screen and centred on FOCAL: real content, chip
    // must not be showing. `{ hidden: true }` — testing-library's role
    // queries exclude aria-hidden elements by default, and this chip
    // legitimately starts aria-hidden; we want to find it regardless of
    // that state to assert on the state itself. Plain `getAttribute`
    // rather than jest-dom's `toHaveAttribute` — this project's test
    // suite doesn't register jest-dom's matchers.
    expect(cardCount()).toBeGreaterThan(0);
    expect(
      screen.getByRole("status", { hidden: true }).getAttribute("aria-hidden")
    ).toBe("true");

    // One deliberately enormous drag rather than a distance tuned to
    // this payload's bbox — jsdom doesn't care about "realistic"
    // coordinates, and a huge screen-space delta clears any bbox at
    // any scale fit-to-screen could plausibly have landed on for a
    // 7-person tree, with margin to spare. Panning is not rubber-banded
    // back toward content the way out-of-bounds SCALE is (only
    // `springScaleIntoBounds` exists), so this position sticks.
    await dragPan([800, 450], [-100_000, -100_000], 20);
    await tick(600);

    expect(cardCount()).toBe(0);
    expect(
      screen.getByRole("status", { hidden: true }).getAttribute("aria-hidden")
    ).toBe("false");
    const action = screen.getByText("treeEmptyViewAction");
    // DOM attribute, not the React prop — `tabIndex={0}` renders as
    // lowercase `tabindex="0"`.
    expect(action.getAttribute("tabindex")).toBe("0");

    fireEvent.click(action);
    // TWEEN_MS-scale settle for the animateTo the click starts, plus
    // the endGestureCull it ends with.
    await tick(600);

    expect(cardCount()).toBeGreaterThan(0);
    expect(
      screen.getByRole("status", { hidden: true }).getAttribute("aria-hidden")
    ).toBe("true");
  }, 30000);
});
