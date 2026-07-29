import { HealthReport } from "@/components/health/HealthReport";

// Thin server shell — membership is already enforced by the RLS-gated
// query in app/t/[treeId]/layout.tsx. Data loading happens client-side:
// the report reads the same IndexedDB-cached tree payload the viewer
// uses, plus one fetch of the tree's medical conditions.
export default async function HealthReportPage({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  return <HealthReport treeId={treeId} personId={personId} />;
}
