import { notFound } from "next/navigation";
import { fetchTreePayload, fetchTreeVersion } from "@/lib/tree/fetch";
import { FamilyTreeViewer } from "@/components/tree/FamilyTreeViewer";

// No `force-dynamic`: the payload fetch goes through unstable_cache
// (tagged tree:{id}, invalidated by mutation actions). The page still
// renders dynamically because the Supabase server client reads cookies
// for auth — that's enough to opt out of static rendering per request
// without forcing a fresh RPC every time.

export default async function TreeCanvas({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  const [payload, version] = await Promise.all([
    fetchTreePayload(treeId),
    fetchTreeVersion(treeId),
  ]);

  const focused = payload.persons.find((p) => p.id === personId);
  if (!focused) notFound();

  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <FamilyTreeViewer
        payload={payload}
        version={version}
        treeId={treeId}
        focusedId={personId}
      />
    </div>
  );
}
