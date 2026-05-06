import { Spinner } from "@/components/ui/Spinner";

export default function TreeV6Loading() {
  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px] flex items-center justify-center bg-neutral-50">
      <div className="ft-fade-in flex flex-col items-center gap-3">
        <Spinner size="lg" />
        <p className="text-sm text-neutral-500">Loading tree…</p>
      </div>
    </div>
  );
}
