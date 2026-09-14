export default function LoadingPersonPage() {
  return (
    <div className="min-h-full bg-neutral-50 px-3 py-5 sm:px-6 sm:py-8" aria-busy="true">
      <div className="mx-auto max-w-4xl rounded-xl border border-neutral-200 bg-white p-6">
        <div className="h-5 w-28 rounded bg-neutral-100" />
        <div className="mt-6 h-8 w-2/3 rounded bg-neutral-100" />
        <div className="mt-8 h-64 rounded-lg bg-neutral-50" />
      </div>
    </div>
  );
}
