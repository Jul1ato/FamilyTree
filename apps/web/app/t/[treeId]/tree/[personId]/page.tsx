import { FamilyTreeViewer } from "@/components/tree/FamilyTreeViewer";

// Data loading happens client-side now: the viewer reads IndexedDB first
// (warm loads paint in <100ms), then fetches /api/trees/[treeId]/payload
// on a miss. Keeping the page server-rendered without the payload means
// the shell ships immediately instead of blocking on a ~550KB DB hit.
// The parent layout's RLS-gated query still enforces membership.

export default async function TreeCanvas({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <FamilyTreeViewer treeId={treeId} focusedId={personId} />
    </div>
  );
}
