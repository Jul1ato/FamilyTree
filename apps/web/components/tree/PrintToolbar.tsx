"use client";

import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import type { PrintModelOk } from "@/lib/tree/print-model";
import type { PrintDocument } from "@/lib/tree/print-document";

// The only interactive things on a print page: a button that opens the
// browser's own print dialog, a button that builds a PDF from the same
// model right here in the browser and hands it back as a download, and
// a choice of what to put the chart on. There is no way to call print()
// or save a file from a server component, and no reason for this to
// know anything else — the labels arrive as props so the page stays the
// single place that reads the locale.
//
// The PDF is not fetched from a server: the model and the page plan are
// already sitting in this component's props (the server built them for
// the on-screen chart anyway), so pdf-lib draws straight from those.
// That is also why this works unmodified on the public share page —
// there is no session to check, because there is no request to make.
//
// The paper choice is plain links rather than state: which sheets exist,
// how large the type is and which way up the page goes are all decided
// by the server when it plans the pages, so changing the answer means
// asking the server again.
//
// The whole bar is `.print-hide`, so it never appears on the paper it
// exists to produce.
export interface PrintPaperOption {
  href: string;
  label: string;
  sub?: string;
  active: boolean;
}

export interface PrintToolbarPdf {
  model: PrintModelOk;
  doc: PrintDocument;
  fileName: string;
}

export function PrintToolbar({
  printLabel,
  showPrint = true,
  printTip,
  backHref,
  backLabel,
  paperLabel,
  paperOptions,
  sheetSummary,
  pdf,
  downloadLabel,
  downloadBusyLabel,
  downloadErrorLabel,
}: {
  printLabel: string;
  showPrint?: boolean;
  /** Shown as a tooltip on the Print button — the one piece of print-
   *  dialog advice worth keeping now that a real download exists. */
  printTip?: string;
  backHref?: string;
  backLabel?: string;
  paperLabel?: string;
  paperOptions?: PrintPaperOption[];
  /** "2 sheets", "1 page" — what pressing Print will actually produce. */
  sheetSummary?: string;
  /** Present only when there is a chart to download — the too-large and
   *  empty states pass none of this. */
  pdf?: PrintToolbarPdf;
  downloadLabel?: string;
  downloadBusyLabel?: string;
  downloadErrorLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const abort=useRef<AbortController|null>(null);
  useEffect(()=>()=>abort.current?.abort(),[]);
  async function download() {
    if (!pdf || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      abort.current=new AbortController();
      const { renderPrintPdfOffThread } = await import("@/lib/tree/print-pdf-client");
      const bytes = await renderPrintPdfOffThread(pdf.model, pdf.doc,abort.current.signal);
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = pdf.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="print-hide print-aside">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-[13px] shadow-sm">
        {showPrint ? <button
          type="button"
          onClick={() => window.print()}
          title={printTip}
          className="rounded-md bg-neutral-900 px-3.5 py-1.5 font-medium text-white hover:bg-neutral-700"
        >
          {printLabel}
        </button> : null}

        {pdf ? (
          <button
            type="button"
            onClick={download}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-3.5 py-1.5 font-medium text-white hover:bg-neutral-700 disabled:opacity-60"
          >
            {busy ? downloadBusyLabel : downloadLabel}
          </button>
        ) : null}

        {paperOptions?.length ? (
          <span className="flex items-center gap-2">
            {paperLabel ? (
              <span className="text-neutral-500">{paperLabel}</span>
            ) : null}
            <span className="inline-flex overflow-hidden rounded-md border border-neutral-300 bg-white">
              {paperOptions.map((o) => (
                <Link
                  key={o.href}
                  href={o.href}
                  aria-current={o.active ? "page" : undefined}
                  className={`flex flex-col justify-center px-2.5 py-1 leading-tight ${
                    o.active
                      ? "bg-neutral-800 text-white"
                      : "text-neutral-600 hover:bg-neutral-100"
                  }`}
                >
                  <span className="font-medium">{o.label}</span>
                  {o.sub ? (
                    <span
                      className={`text-[11px] ${
                        o.active ? "text-neutral-300" : "text-neutral-500"
                      }`}
                    >
                      {o.sub}
                    </span>
                  ) : null}
                </Link>
              ))}
            </span>
          </span>
        ) : null}

        {sheetSummary ? (
          <span className="text-neutral-500">{sheetSummary}</span>
        ) : null}

        {backHref && backLabel ? (
          <Link
            href={backHref}
            className="ml-auto text-neutral-500 hover:text-neutral-900"
          >
            {backLabel}
          </Link>
        ) : null}
      </div>
      {failed && downloadErrorLabel ? (
        <p className="mt-2 text-[12px] text-red-600">{downloadErrorLabel}</p>
      ) : null}
    </div>
  );
}
