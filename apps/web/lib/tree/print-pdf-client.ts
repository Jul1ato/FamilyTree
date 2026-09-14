import type { PrintModelOk } from "./print-model";
import type { PrintDocument } from "./print-document";
export function renderPrintPdfOffThread(
  model: PrintModelOk,
  doc: PrintDocument,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./print-pdf.worker.ts", import.meta.url),
    );
    const dispose = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      dispose();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const timeout = setTimeout(() => {
      dispose();
      reject(new Error("pdf_timeout"));
    }, 120000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    worker.onmessage = ({
      data,
    }: {
      data: { bytes?: Uint8Array; error?: string };
    }) => {
      dispose();
      if (data.bytes) resolve(data.bytes);
      else reject(new Error("pdf_failed"));
    };
    worker.onerror = () => {
      dispose();
      reject(new Error("pdf_failed"));
    };
    worker.postMessage({ model, doc });
  });
}
