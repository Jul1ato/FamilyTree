import { Skeleton } from "@/components/ui/Skeleton";

// Mirrors the real profile's geometry — the back links, the avatar and
// name block, the contribution grid, then the feed. A skeleton whose
// shape doesn't match what arrives makes the page visibly jump, which is
// the impression this is here to remove.
export default function MemberProfileLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-3xl p-6">
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-24" />
      </div>

      <div className="flex items-start gap-4">
        <Skeleton className="h-14 w-14 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>

      <div className="mt-6 space-y-5">
        <Skeleton className="h-[132px] rounded-lg" />
        <div className="space-y-2">
          <Skeleton className="h-3 w-28" />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 rounded-md" />
          ))}
        </div>
      </div>
    </main>
  );
}
