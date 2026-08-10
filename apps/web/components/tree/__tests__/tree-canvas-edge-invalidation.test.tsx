// @vitest-environment jsdom
//
// Regression for the stale-edge-bitmap bug: the data effect used to call
// an UNFORCED draw() on every prop change, including when `edges` itself
// changed identity (a focus/mode switch producing a brand-new layout).
// The offscreen edge-snapshot cache rate-limits restrokes to at most one
// per EDGE_SNAPSHOT_MS regardless of why one was requested, so a layout
// swap landing inside that window just blitted the PREVIOUS layout's
// connector bitmap over the new layout's dots — lines pointing at cards
// that had since moved. See TreeCanvas.tsx's `prevEdgesRef` effect.
//
// jsdom has no real 2D canvas context, so this stubs
// HTMLCanvasElement.prototype.getContext with a spy object and uses
// `moveTo` calls as the "a restroke actually happened" signal: it is
// called only inside `refreshEdgeSnapshot`'s path-building loop, nowhere
// else in TreeCanvas's draw path.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import {
  TreeCanvas,
  type TreeCanvasDots,
  type TreeCanvasEdges,
} from "@/components/tree/TreeCanvas";

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let moveToCalls = 0;

function fakeContext() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(() => {
      moveToCalls++;
    }),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    set fillStyle(_: string) {},
    set strokeStyle(_: string) {},
    set globalAlpha(_: number) {},
    set lineWidth(_: number) {},
  } as unknown as CanvasRenderingContext2D;
}

const DOTS: TreeCanvasDots = {
  xy: new Float32Array([0, 0]),
  cls: new Uint8Array([0]),
  count: 1,
};

function edgesOf(x: number): TreeCanvasEdges {
  return {
    xy: new Float32Array([0, 0, x, x]),
    starts: new Uint32Array([0, 4]),
    count: 1,
  };
}

describe("TreeCanvas edge-snapshot invalidation on layout swap", () => {
  beforeEach(() => {
    moveToCalls = 0;
    vi.stubGlobal("ResizeObserver", NoopResizeObserver);
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => fakeContext()
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const readView = () => ({ s: 1, tx: 0, ty: 0 });

  it("forces a restroke when the edges prop changes identity, even inside the rate-limit window", () => {
    const edgesA = edgesOf(100);
    const { rerender } = render(
      <TreeCanvas
        active
        dots={DOTS}
        edges={edgesA}
        focus={null}
        readView={readView}
      />
    );
    // First mount: no cache yet, edgeSnapshotPlan forces a restroke on
    // its own regardless of this fix.
    expect(moveToCalls).toBeGreaterThan(0);
    const afterMount = moveToCalls;

    // A brand-new layout, milliseconds later — well inside
    // EDGE_SNAPSHOT_MS (160ms). Without the fix this would blit the
    // stale bitmap from edgesA and skip the restroke entirely.
    const edgesB = edgesOf(300);
    rerender(
      <TreeCanvas
        active
        dots={DOTS}
        edges={edgesB}
        focus={null}
        readView={readView}
      />
    );
    expect(moveToCalls).toBeGreaterThan(afterMount);
  });

  it("does NOT force a restroke when edges is unchanged (no jank regression)", () => {
    const edgesA = edgesOf(100);
    const { rerender } = render(
      <TreeCanvas
        active
        dots={DOTS}
        edges={edgesA}
        focus={null}
        readView={readView}
      />
    );
    const afterMount = moveToCalls;
    expect(afterMount).toBeGreaterThan(0);

    // Only `focus` changes; `edges` keeps the same reference. Inside the
    // rate-limit window this must stay a plain blit — forcing here would
    // reintroduce the per-frame restroke cost the cache exists to avoid.
    rerender(
      <TreeCanvas
        active
        dots={DOTS}
        edges={edgesA}
        focus={{ x: 10, y: 10 }}
        readView={readView}
      />
    );
    expect(moveToCalls).toBe(afterMount);
  });
});
