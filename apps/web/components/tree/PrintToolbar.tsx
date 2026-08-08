"use client";

// The only interactive thing on a print page: a button that opens the
// browser's own print dialog. There is no way to do this from a server
// component, and no reason for it to know anything — the labels arrive
// as props so the page stays the single place that reads the locale.
//
// The whole bar is `.print-hide`, so it never appears on the paper it
// exists to produce.
export function PrintToolbar({
  printLabel,
  hint,
  backHref,
  backLabel,
}: {
  printLabel: string;
  hint: string;
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <div className="print-hide mb-4 flex flex-wrap items-center gap-3 border-b border-neutral-200 pb-3 text-[13px]">
      <button
        type="button"
        onClick={() => window.print()}
        className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white hover:bg-neutral-700"
      >
        {printLabel}
      </button>
      {backHref && backLabel ? (
        <a href={backHref} className="text-neutral-500 hover:text-neutral-900">
          {backLabel}
        </a>
      ) : null}
      <span className="ml-auto text-neutral-500">{hint}</span>
    </div>
  );
}
