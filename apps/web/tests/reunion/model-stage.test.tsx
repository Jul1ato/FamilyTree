// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModelStage } from "@/components/reunion/ModelStage";

const { getInstance } = vi.hoisted(() => ({ getInstance: vi.fn() }));
vi.mock("gaussian-splat-renderer-for-lam", () => ({
  GaussianSplatRenderer: { getInstance },
}));
let options: { loadProgress: (n: number) => void; downloadProgress: (n: number) => void };
const dispose = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => null }));
  getInstance.mockImplementation(async (el, _src, opts) => {
    options = opts;
    el.appendChild(document.createElement("canvas"));
    return { dispose, controls: {} };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount() {
  const onReady = vi.fn();
  const onFail = vi.fn();
  const view = render(<ModelStage src="/api/models/test.zip" speaking={false} onReady={onReady} onFail={onFail} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return { ...view, onReady, onFail };
}
it("waits for the splat scene, not just an empty canvas", async () => {
  const { onReady, onFail } = await mount();
  expect(getInstance).toHaveBeenCalledOnce();
  expect(onReady).not.toHaveBeenCalled();
  await act(async () => options.loadProgress(1));
  expect(onReady).toHaveBeenCalledOnce();
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(onFail).not.toHaveBeenCalled();
});
it("allows a slow load past the old 45-second deadline and extends on progress", async () => {
  const { onReady, onFail } = await mount();
  await act(async () => { await vi.advanceTimersByTimeAsync(90_000); options.downloadProgress(0.5); });
  await act(async () => { await vi.advanceTimersByTimeAsync(90_000); options.loadProgress(1); });
  expect(onReady).toHaveBeenCalledOnce();
  expect(onFail).not.toHaveBeenCalled();
});
it("fails a stalled scene even when a canvas exists, and ignores late completion", async () => {
  const { onReady, onFail } = await mount();
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(onFail).toHaveBeenCalledOnce();
  await act(async () => options.loadProgress(1));
  expect(onReady).not.toHaveBeenCalled();
});
it("can render without the optional idle animation", async () => {
  vi.mocked(fetch).mockRejectedValue(new Error("offline animation"));
  const { onReady, onFail } = await mount();
  await act(async () => options.loadProgress(1));
  expect(onReady).toHaveBeenCalledOnce();
  expect(onFail).not.toHaveBeenCalled();
});
it("reports WebGL context loss once", async () => {
  const { container, onFail } = await mount();
  await act(async () => options.loadProgress(1));
  act(() => {
    container.querySelector("canvas")!.dispatchEvent(new Event("webglcontextlost"));
    container.querySelector("canvas")!.dispatchEvent(new Event("webglcontextlost"));
  });
  expect(onFail).toHaveBeenCalledOnce();
});
it("ignores completion after closing the stage", async () => {
  const { unmount, onReady, onFail } = await mount();
  unmount();
  await act(async () => options.loadProgress(1));
  expect(onReady).not.toHaveBeenCalled();
  expect(onFail).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledOnce();
});
