export default function TrashLoading() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <div className="h-6 w-40 animate-pulse rounded bg-neutral-200" />
        <div className="h-4 w-24 animate-pulse rounded bg-neutral-100" />
      </div>
      <div className="space-y-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="h-14 animate-pulse rounded border border-neutral-200 bg-white"
          />
        ))}
      </div>
    </main>
  );
}
