import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TreeDashboard({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const db = await createSupabaseServerClient();

  const [
    { count: personCount },
    { count: relationCount },
    { count: placeholderCount },
    { data: samplePersons },
  ] = await Promise.all([
    db.from("persons").select("*", { count: "exact", head: true }).eq("tree_id", treeId),
    db.from("relations").select("*", { count: "exact", head: true }).eq("tree_id", treeId),
    db
      .from("persons")
      .select("*", { count: "exact", head: true })
      .eq("tree_id", treeId)
      .eq("is_placeholder", true),
    db
      .from("persons")
      .select("id, name, gender, nickname, birth_date_raw")
      .eq("tree_id", treeId)
      .eq("is_placeholder", false)
      .order("source_id", { ascending: true })
      .limit(10),
  ]);

  return (
    <main className="mx-auto max-w-3xl p-6">
      <h2 className="mb-4 text-xl font-semibold">Dashboard</h2>

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Persons" value={personCount ?? 0} />
        <Stat label="Relations" value={relationCount ?? 0} />
        <Stat label="N.N. placeholders" value={placeholderCount ?? 0} />
      </div>

      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-medium text-neutral-600">
          First 10 persons
        </h3>
        <ul className="divide-y divide-neutral-100">
          {samplePersons?.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2 text-sm">
              <span>
                {p.name}
                {p.nickname ? (
                  <span className="ml-2 text-xs text-neutral-500">&ldquo;{p.nickname}&rdquo;</span>
                ) : null}
              </span>
              <span className="text-xs uppercase text-neutral-400">{p.gender}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-6 flex items-center gap-3">
        <Link
          href={`/t/${treeId}/tree`}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          Open visual tree →
        </Link>
        <Link href="/trees" className="text-sm text-neutral-500 underline">
          Back to trees
        </Link>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded border border-neutral-200 bg-white p-4">
      <div className="text-2xl font-semibold tabular-nums">
        {value.toLocaleString()}
      </div>
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
    </div>
  );
}
