import { Skeleton } from "@/components/ui/Skeleton";

// Mirrors the real profile's geometry — the back links, the sidebar
// card, the stats row, the contribution grid, then the feed. A skeleton
// whose shape doesn't match what arrives makes the page visibly jump,
// which is the impression this is here to remove.
export default function MemberProfileLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-5xl p-6">
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-24" />
      </div>

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="md:order-last">
          <Skeleton className="h-64 rounded-lg" />
        </div>

        <div className="min-w-0 space-y-5">
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
          <Skeleton className="h-[132px] rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-3 w-28" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 rounded-md" />
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
