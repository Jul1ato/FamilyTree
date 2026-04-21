import { notFound } from "next/navigation";
import { fetchTreePayload } from "@/lib/tree/fetch";
import { FamilyTreeViewer } from "@/components/tree/FamilyTreeViewer";

export const dynamic = "force-dynamic";

export default async function TreeCanvas({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  const payload = await fetchTreePayload(treeId);

  const focused = payload.persons.find((p) => p.id === personId);
  if (!focused) notFound();

  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <FamilyTreeViewer payload={payload} treeId={treeId} focusedId={personId} />
    </div>
  );
}
