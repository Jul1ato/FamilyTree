import { redirect } from "next/navigation";
import { defaultFocusPersonId } from "@/lib/tree/fetch";

// /t/[treeId]/health — no person in URL yet. Pick the default (first
// real person) and redirect to the canonical URL, same as /tree. No
// person at all (a fresh, empty tree) sends the visitor to /start
// instead of 404ing.
export default async function HealthIndex({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const id = await defaultFocusPersonId(treeId);
  if (!id) redirect(`/t/${treeId}/start`);
  redirect(`/t/${treeId}/health/${id}`);
}
