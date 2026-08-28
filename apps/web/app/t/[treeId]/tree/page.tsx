import { redirect } from "next/navigation";
import { defaultFocusPersonId } from "@/lib/tree/fetch";

// /t/[treeId]/tree — no person in URL yet. Pick the default (first real
// person) and redirect to the canonical URL. No person at all (a fresh,
// empty tree) sends the visitor to /start instead of 404ing.
export default async function TreeIndex({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const id = await defaultFocusPersonId(treeId);
  if (!id) redirect(`/t/${treeId}/start`);
  // Straight to the V6 viewer — /tree/[personId] is itself only a
  // redirect there now, so going via it would just add a hop.
  redirect(`/t/${treeId}/tree-v6/${id}`);
}
