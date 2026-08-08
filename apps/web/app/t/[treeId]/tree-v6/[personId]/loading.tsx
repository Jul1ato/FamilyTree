import { Spinner } from "@/components/ui/Spinner";

export default function TreeV6Loading() {
  return (
    <div className="flex h-full items-center justify-center overflow-hidden bg-neutral-50">
      <div className="ft-fade-in flex flex-col items-center gap-3">
        <Spinner size="lg" />
        <p className="text-sm text-neutral-500">Loading tree…</p>
      </div>
    </div>
  );
}
