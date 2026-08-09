"use client";

// The only interactive thing on a print page: a button that opens the
// browser's own print dialog, and a choice of what to put the chart on.
// There is no way to call print() from a server component, and no reason
// for this to know anything else — the labels and the hrefs arrive as
// props so the page stays the single place that reads the locale.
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
  title?: string;
  active: boolean;
}

export function PrintToolbar({
  printLabel,
  hint,
  backHref,
  backLabel,
  paperLabel,
  paperOptions,
  sheetSummary,
}: {
  printLabel: string;
  hint: string;
  backHref?: string;
  backLabel?: string;
  paperLabel?: string;
  paperOptions?: PrintPaperOption[];
  /** "2 sheets", "1 page" — what pressing Print will actually produce. */
  sheetSummary?: string;
}) {
  return (
    <div className="print-hide print-aside">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-md bg-neutral-900 px-3.5 py-1.5 font-medium text-white hover:bg-neutral-700"
        >
          {printLabel}
        </button>

        {paperOptions?.length ? (
          <span className="flex items-center gap-2">
            {paperLabel ? (
              <span className="text-neutral-500">{paperLabel}</span>
            ) : null}
            <span className="inline-flex overflow-hidden rounded-md border border-neutral-300 bg-white">
              {paperOptions.map((o) => (
                <a
                  key={o.href}
                  href={o.href}
                  title={o.title}
                  aria-current={o.active ? "page" : undefined}
                  className={`px-2.5 py-1.5 ${
                    o.active
                      ? "bg-neutral-800 font-medium text-white"
                      : "text-neutral-600 hover:bg-neutral-100"
                  }`}
                >
                  {o.label}
                </a>
              ))}
            </span>
          </span>
        ) : null}

        {sheetSummary ? (
          <span className="text-neutral-500">{sheetSummary}</span>
        ) : null}

        {backHref && backLabel ? (
          <a
            href={backHref}
            className="ml-auto text-neutral-500 hover:text-neutral-900"
          >
            {backLabel}
          </a>
        ) : null}
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-neutral-500">
        {hint}
      </p>
    </div>
  );
}
