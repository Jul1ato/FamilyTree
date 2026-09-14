import { redirect } from "next/navigation";
import { querySchema } from "@/lib/insights/types";
import { InsightsLoader } from "@/components/insights/InsightsLoader";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { treeId } = await params,
    { q } = await searchParams;
  let query = querySchema.parse({});
  try {
    if (q) query = querySchema.parse(JSON.parse(q));
  } catch {
    redirect(`/t/${treeId}/insights`);
  }
  return <InsightsLoader treeId={treeId} query={query}/>;
}
