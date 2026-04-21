import { redirect, notFound } from "next/navigation";
import { defaultFocusPersonId } from "@/lib/tree/fetch";

// /t/[treeId]/tree — no person in URL yet. Pick the default (first real
// person) and redirect to the canonical URL.
export default async function TreeIndex({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const id = await defaultFocusPersonId(treeId);
  if (!id) notFound();
  redirect(`/t/${treeId}/tree/${id}`);
}
