import { Skeleton } from "@/components/ui/Skeleton";

export default function ChangesLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-3xl p-6">
      <div className="mb-1 flex items-baseline justify-between gap-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-24" />
      </div>
      <Skeleton className="mb-4 h-4 w-80" />

      <div className="mb-4 flex gap-6 rounded-md border border-neutral-200 bg-white px-4 py-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-14" />
            <Skeleton className="h-4 w-10" />
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-7 w-24" />
      </div>

      <Skeleton className="mb-2 h-3 w-20" />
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
