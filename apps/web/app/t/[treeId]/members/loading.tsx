// Prefetched by Next.js when the user hovers the Members tab link, so
// the skeleton appears the moment they click — real data streams in
// behind it. Without this the whole page waits on round-trips.

import { Skeleton } from "@/components/ui/Skeleton";

export default function MembersLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Skeleton
            key={i}
            className="h-12 rounded border border-neutral-200"
          />
        ))}
      </div>
    </main>
  );
}
