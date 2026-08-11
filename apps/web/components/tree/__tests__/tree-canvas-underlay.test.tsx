// @vitest-environment jsdom
//
// Coverage for the skeleton-underlay mechanism (see TreeCanvas.tsx's doc
// comment and setUnderlay/writeVisibility): `setUnderlay(true)` shows this
// canvas independently of `active`, and while `active` is false the draw
// path must skip the edge-snapshot pass and the focus ring — both only
// make sense when this canvas actually owns the frame — while the node
// passes still paint (they're what make the underlay a skeleton in the
// first place).
//
// jsdom has no real 2D canvas context, so this reuses the fake-context +
// call-counting pattern from tree-canvas-edge-invalidation.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRef } from "react";
import { render, cleanup } from "@testing-library/react";
import {
  TreeCanvas,
  type TreeCanvasDots,
  type TreeCanvasEdges,
  type TreeCanvasHandle,
} from "@/components/tree/TreeCanvas";

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let fillCalls = 0;
let moveToCalls = 0;
let arcCalls = 0;
let clearRectCalls = 0;

function fakeContext() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(() => {
      clearRectCalls++;
    }),
    beginPath: vi.fn(),
    moveTo: vi.fn(() => {
      moveToCalls++;
    }),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(() => {
      fillCalls++;
    }),
    rect: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(() => {
      arcCalls++;
    }),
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
  xy: new Float32Array([0, 0, 100, 100]),
  cls: new Uint8Array([0, 1]),
  count: 2,
};

function edgesOf(x: number): TreeCanvasEdges {
  return {
    xy: new Float32Array([0, 0, x, x]),
    starts: new Uint32Array([0, 4]),
    count: 1,
  };
}

const FOCUS = { x: 10, y: 10 };
// DOM-band scale (> LOW_DETAIL_EXIT_SCALE): matches where the underlay is
// actually used — `active` is false there, driven by canvasMode.
const readView = () => ({ s: 0.6, tx: 0, ty: 0 });

function mountCanvas(active: boolean) {
  const ref = createRef<TreeCanvasHandle>();
  const result = render(
    <TreeCanvas
      ref={ref}
      active={active}
      dots={DOTS}
      edges={edgesOf(50)}
      focus={FOCUS}
      readView={readView}
    />
  );
  const canvasEl = result.container.querySelector(
    "canvas"
  ) as HTMLCanvasElement;
  return { ref, canvasEl, ...result };
}

describe("TreeCanvas skeleton underlay", () => {
  beforeEach(() => {
    fillCalls = 0;
    moveToCalls = 0;
    arcCalls = 0;
    clearRectCalls = 0;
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

  it("is hidden and inert while inactive with the underlay off", () => {
    const { canvasEl } = mountCanvas(false);
    expect(canvasEl.style.visibility).toBe("hidden");
    expect(fillCalls).toBe(0);
    expect(moveToCalls).toBe(0);
    expect(arcCalls).toBe(0);
  });

  it("setUnderlay(true) while inactive shows the canvas and paints nodes only — no edge pass, no focus ring", () => {
    const { ref, canvasEl } = mountCanvas(false);
    ref.current!.setUnderlay(true);
    expect(canvasEl.style.visibility).toBe("visible");
    expect(fillCalls).toBeGreaterThan(0);
    expect(moveToCalls).toBe(0);
    expect(arcCalls).toBe(0);
  });

  it("setUnderlay(false) hides the canvas again and draw() becomes a no-op", () => {
    const { ref, canvasEl } = mountCanvas(false);
    ref.current!.setUnderlay(true);
    expect(canvasEl.style.visibility).toBe("visible");

    ref.current!.setUnderlay(false);
    expect(canvasEl.style.visibility).toBe("hidden");

    clearRectCalls = 0;
    ref.current!.draw();
    expect(clearRectCalls).toBe(0);
  });

  it("active=true baseline is unchanged: edges and the focus ring still draw", () => {
    const { canvasEl } = mountCanvas(true);
    expect(canvasEl.style.visibility).toBe("visible");
    expect(moveToCalls).toBeGreaterThan(0);
    expect(arcCalls).toBeGreaterThan(0);
  });

  it("a React re-render flipping `active` to false cannot clobber an in-gesture setUnderlay(true)", () => {
    const { ref, canvasEl, rerender } = mountCanvas(true);
    ref.current!.setUnderlay(true);

    rerender(
      <TreeCanvas
        ref={ref}
        active={false}
        dots={DOTS}
        edges={edgesOf(50)}
        focus={FOCUS}
        readView={readView}
      />
    );
    // If `visibility` were still a plain style value keyed off `active`,
    // this re-render would have reset it to "hidden" — see TreeCanvas's
    // `writeVisibility` comment for why it's the single writer instead.
    expect(canvasEl.style.visibility).toBe("visible");
  });

  it("setUnderlay is idempotent — a redundant call with the same value does not repaint", () => {
    const { ref } = mountCanvas(false);
    ref.current!.setUnderlay(true);
    clearRectCalls = 0;
    ref.current!.setUnderlay(true);
    expect(clearRectCalls).toBe(0);
  });
});
