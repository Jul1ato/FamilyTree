// @vitest-environment jsdom
//
// Regression test for the "show notes" bug: FamilyTreeViewerV6 passed
// PersonDrawer a fresh `{code, showNotes}` object literal every render
// (FamilyTreeViewerV6.tsx ~3589). The viewer re-renders on every
// `viewVer` bump — which happens continuously during panning, roughly
// every 160-200ms — so PersonDrawer's notes-fetch effect (keyed on
// `shareContext` among other things) restarted before its in-flight
// fetch ever resolved, over and over. Each restart still issued a real
// network call, which is what saturated sharePersonRateLimit in
// production and left notes permanently blank.
//
// The fix is a useMemo'd `drawerShareContext` keyed on
// [share?.code, share?.showNotes] (restores the drawer's own memo()
// bail-out) plus an AbortController on the fetch itself. This test
// mounts the real viewer + real PersonDrawer (unlike
// share-scope-init.test.tsx, which stubs next/dynamic to a no-op —
// here we need the actual drawer, since that's the component with the
// bug) and drives several viewVer bumps via wheel-pan gestures while a
// deliberately slow /person/ response is still in flight, so a restart
// loop would show up as more than one network call.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { PersonDrawer as RealPersonDrawer } from "@/components/tree/PersonDrawer";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
// Both of FamilyTreeViewerV6's dynamic() calls (PersonDrawer, AiChatPanel)
// resolve to the real PersonDrawer here — AiChatPanel never mounts in
// share mode (`{!share && aiOpen ? <AiChatPanel/> : null}`), so this is
// safe, and it avoids reintroducing the no-op stub that would hide the
// very component under test.
vi.mock("next/dynamic", () => ({
  default: () => RealPersonDrawer,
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

function mkPerson(id: string): TreePerson {
  return {
    id,
    name: id,
    gender: "X",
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

function buildPayload(): TreePayload {
  const persons = [mkPerson("FOCAL"), mkPerson("DAD"), mkPerson("MOM")];
  const rel = (p1: string, p2: string, kind: number) =>
    [p1, p2, kind, null, null, null, null, null] as TreePayload["relations"][number];
  const relations = [rel("DAD", "MOM", 1), rel("FOCAL", "DAD", 3), rel("FOCAL", "MOM", 3)];
  return { persons, relations };
}

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const RECT = {
  x: 0, y: 0, top: 0, left: 0, right: 1600, bottom: 900, width: 1600, height: 900,
  toJSON() {},
} as DOMRect;

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const SHARE_CODE = "c".repeat(64);
const PERSON_FETCH_DELAY_MS = 500;

describe("share-mode notes fetch survives repeated pan re-renders", () => {
  let personFetchCalls: string[];

  beforeEach(() => {
    personFetchCalls = [];
    vi.stubGlobal("ResizeObserver", RO);
    vi.stubGlobal("Worker", undefined);
    HTMLElement.prototype.getBoundingClientRect = () => RECT;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
    (Element.prototype as any).scrollIntoView = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const href = String(url);
        if (href.includes("/payload")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ payload: buildPayload(), version: "v1" }),
          };
        }
        if (href.includes("/person/")) {
          personFetchCalls.push(href);
          // Deliberately slower than a single pan-restart cycle — if the
          // notes effect restarts on every viewVer bump, this response
          // arriving late is exactly what let each restart's fetch pile
          // up instead of the first one ever finishing.
          await new Promise((resolve) => setTimeout(resolve, PERSON_FETCH_DELAY_MS));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: "FOCAL",
              notes: "Secret notes here",
              birthDateRaw: null,
              deathDateRaw: null,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      })
    );
    vi.useFakeTimers({
      toFake: [
        "setTimeout", "clearTimeout", "setInterval", "clearInterval",
        "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date",
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fetches a share visitor's notes exactly once despite continuous panning", async () => {
    const { FamilyTreeViewerV6 } = await import("@/components/tree/FamilyTreeViewerV6");
    render(
      <FamilyTreeViewerV6
        treeId="t1"
        focusedId="FOCAL"
        share={{
          code: SHARE_CODE,
          rootPersonId: "FOCAL",
          mode: "extended",
          gensUp: 9,
          gensDown: 3,
          showNotes: true,
        }}
      />
    );

    // Let the payload load and the drawer's mount-time notes fetch fire.
    await tick(50);
    expect(personFetchCalls.length).toBe(1);

    const viewport = document.querySelector("div.touch-none");
    expect(viewport).toBeTruthy();

    // Six pan gestures, each ending in a wheel-idle timeout
    // (WHEEL_IDLE_MS = 140ms) that unconditionally bumps `viewVer` —
    // the same mechanism a real drag triggers continuously. The first
    // /person/ response (500ms) is still pending through most of this.
    for (let i = 0; i < 6; i++) {
      const wheelEvent = new WheelEvent("wheel", {
        deltaX: 5,
        deltaY: 5,
        deltaMode: 0,
        clientX: 800,
        clientY: 450,
        bubbles: true,
        cancelable: true,
      });
      viewport!.dispatchEvent(wheelEvent);
      await tick(200);
    }

    // Flush the delayed response and the resulting onPatchPerson.
    await tick(600);

    expect(personFetchCalls.length).toBe(1);
    expect(document.body.textContent).toContain("Secret notes here");
  }, 30000);
});
