import { afterEach, expect, it, vi } from "vitest";
import { renderPrintPdfOffThread } from "../print-pdf-client";
import type { PrintModelOk } from "../print-model";
import type { PrintDocument } from "../print-document";
class WorkerStub {
  static current: WorkerStub;
  terminate = vi.fn();
  postMessage = vi.fn();
  onmessage?: (e: { data: object }) => void;
  onerror?: () => void;
  constructor() {
    WorkerStub.current = this;
  }
}
const model = {} as PrintModelOk,
  doc = {} as PrintDocument;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("returns bytes and disposes the worker", async () => {
  vi.stubGlobal("Worker", WorkerStub);
  const result = renderPrintPdfOffThread(model, doc);
  const bytes = new Uint8Array([37, 80, 68, 70]);
  WorkerStub.current.onmessage?.({ data: { bytes } });
  expect(await result).toEqual(bytes);
  expect(WorkerStub.current.terminate).toHaveBeenCalledTimes(1);
});
it("disposes on cancellation or worker failure so navigation stays available", async () => {
  vi.stubGlobal("Worker", WorkerStub);
  const controller = new AbortController();
  const result = renderPrintPdfOffThread(model, doc, controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(WorkerStub.current.terminate).toHaveBeenCalled();
  const failed = renderPrintPdfOffThread(model, doc);
  WorkerStub.current.onerror?.();
  await expect(failed).rejects.toThrow("pdf_failed");
  expect(WorkerStub.current.terminate).toHaveBeenCalled();
});
it("bounds a nonresponding worker", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", WorkerStub);
  const result = renderPrintPdfOffThread(model, doc);
  const assertion = expect(result).rejects.toThrow("pdf_timeout");
  await vi.advanceTimersByTimeAsync(120000);
  await assertion;
  expect(WorkerStub.current.terminate).toHaveBeenCalled();
});
