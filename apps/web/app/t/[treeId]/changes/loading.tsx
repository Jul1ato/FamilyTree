import { Skeleton } from "@/components/ui/Skeleton";

// Mirrors the real page: title row, intro, the three-column stat bar and
// the two-row filter toolbar. Kept in step with page.tsx / HeaderStats /
// ChangesToolbar deliberately — a skeleton whose shape doesn't match
// what arrives makes the page visibly jump on load, which is the exact
// impression the layout work was meant to remove.
export default function ChangesLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-3xl p-6">
      <div className="mb-1 flex items-baseline justify-between gap-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-24" />
      </div>
      <Skeleton className="mb-5 h-4 w-80" />

      <div className="mb-5 grid grid-cols-3 divide-x divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {[0, 1, 2].map((i) => (
          <div key={i} className="px-4 py-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-2 h-5 w-12" />
          </div>
        ))}
      </div>

      <div className="pb-3 pt-4">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 flex-1" />
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-24" />
        </div>
        <Skeleton className="mt-2 h-8 w-[26rem] max-w-full" />
      </div>

      <Skeleton className="mb-2 mt-4 h-3 w-20" />
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="flex gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0"
          >
            <Skeleton className="h-7 w-7 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
