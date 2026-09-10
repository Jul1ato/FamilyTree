import { Skeleton } from "@/components/ui/Skeleton";

export default function ResearchLoading() {
  return <main aria-busy="true" className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
    <Skeleton className="h-7 w-44" />
    <Skeleton className="h-4 w-full max-w-xl" />
    <div className="space-y-5 rounded-md border border-neutral-200 p-6">
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-4 w-full max-w-lg" />
      <Skeleton className="h-48" />
    </div>
  </main>;
}
