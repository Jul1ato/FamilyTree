// @vitest-environment jsdom
//
// The share prop widened from {code, rootPersonId, gensDown} to
// {code, rootPersonId, mode, gensUp, gensDown, showNotes} (sharing
// overhaul plan, Step 3). The one thing worth a real mount for: a share
// link's scope has to actually become the viewer's opening state absent
// any `?view=`/`?gens*=` override — a regression here would mean every
// non-"branch" share link silently reopens as "production" instead of
// the scope its creator picked.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, screen, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
// Pre-warm PersonDrawer's whole module graph. The mounted viewer kicks
// off a fire-and-forget import of the drawer chunk; on a loaded machine
// (the deploy script's full-suite run) it can land AFTER this
// environment is torn down, and vite-node then refuses to transform the
// tail of the chain (field-labels, escape-like, …) — an unhandled
// EnvironmentTeardownError pinned on this file. share-notes-once never
// flakes for exactly this reason: it imports the real PersonDrawer up
// front, so the late import resolves from the module cache.
import "@/components/tree/PersonDrawer";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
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

describe("share prop → opening scope", () => {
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

  it("opens on the share's mode and generation bounds, not the member defaults", async () => {
    const { FamilyTreeViewerV6 } = await import("@/components/tree/FamilyTreeViewerV6");
    render(
      <FamilyTreeViewerV6
        treeId="t1"
        focusedId="FOCAL"
        share={{
          code: "c".repeat(64),
          rootPersonId: "FOCAL",
          mode: "extended",
          gensUp: 9,
          gensDown: 3,
          showNotes: false,
        }}
      />
    );
    await tick(50);
    await tick(50);
    await tick(600);

    // The toolbar's active-filter label — "extended", not the
    // member-mode default of "production" ("toolbarViewClose").
    expect(document.body.textContent).toContain("toolbarViewExtended");
    expect(document.body.textContent).not.toContain("toolbarViewClose");

    // Both sliders hold the share's own bounds, even though "extended"
    // doesn't read them for layout — the state itself must still come
    // from the share, not from the member defaults, in case the visitor
    // switches to a mode that does.
    const up = screen.getByRole("slider", { name: "toolbarAncestors" }) as HTMLInputElement;
    const down = screen.getByRole("slider", { name: "toolbarDescendants" }) as HTMLInputElement;
    expect(up.value).toBe("9");
    expect(down.value).toBe("3");
  }, 30000);

  it("still defaults to production with no share prop at all", async () => {
    const { FamilyTreeViewerV6 } = await import("@/components/tree/FamilyTreeViewerV6");
    render(<FamilyTreeViewerV6 treeId="t1" focusedId="FOCAL" />);
    await tick(50);
    await tick(50);
    await tick(600);

    expect(document.body.textContent).toContain("toolbarViewClose");
  }, 30000);
});
