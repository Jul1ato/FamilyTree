import Link from "next/link";
import { ImportForm } from "./ImportForm";

export default function ImportTreePage() {
  return (
    <main className="mx-auto max-w-xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">Import a family tree</h1>
        <Link href="/trees" className="text-sm text-neutral-500 underline">
          Back
        </Link>
      </div>

      <p className="mb-4 text-sm text-neutral-600">
        Upload a <code className="rounded bg-neutral-100 px-1 text-xs">.hzb</code>{" "}
        backup file from Haza-Data. We&apos;ll parse the persons and
        relations and create a new tree you&apos;re the owner of. Expect
        10–15 s for a tree of around 13 000 people.
      </p>

      <ImportForm />
    </main>
  );
}
