import { redirect, notFound } from "next/navigation";
import { defaultFocusPersonId } from "@/lib/tree/fetch";

// /t/[treeId]/health — no person in URL yet. Pick the default (first
// real person) and redirect to the canonical URL, same as /tree.
export default async function HealthIndex({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const id = await defaultFocusPersonId(treeId);
  if (!id) notFound();
  redirect(`/t/${treeId}/health/${id}`);
}
