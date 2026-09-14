import { renderPrintPdf } from "./print-pdf";
import type { PrintModelOk } from "./print-model";
import type { PrintDocument } from "./print-document";
self.onmessage = async (
  event: MessageEvent<{ model: PrintModelOk; doc: PrintDocument }>,
) => {
  try {
    const bytes = await renderPrintPdf(event.data.model, event.data.doc);
    self.postMessage({ bytes }, { transfer: [bytes.buffer as ArrayBuffer] });
  } catch {
    self.postMessage({ error: "pdf_failed" });
  }
};
