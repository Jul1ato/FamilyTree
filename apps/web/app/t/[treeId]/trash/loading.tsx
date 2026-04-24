import { Skeleton } from "@/components/ui/Skeleton";

export default function TrashLoading() {
  return (
    <main className="ft-fade-in mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="space-y-2">
        {[0, 1].map((i) => (
          <Skeleton
            key={i}
            className="h-14 rounded border border-neutral-200"
          />
        ))}
      </div>
    </main>
  );
}
