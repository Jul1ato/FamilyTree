import { notFound, redirect } from "next/navigation";
import {
  loadInsights,
  publicSnapshot,
  InsightsError,
} from "@/lib/insights/server";
import { querySchema } from "@/lib/insights/types";
import { InsightsPage } from "@/components/insights/InsightsPage";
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
  let data;
  try {
    data = await loadInsights(treeId, query);
  } catch (error) {
    if (error instanceof InsightsError) {
      if (error.status === 401) redirect("/login");
      if (error.status === 403 || error.status === 404) notFound();
      if (error.status === 400) redirect(`/t/${treeId}/insights`);
    }
    throw error;
  }
  return (
    <InsightsPage
      key={JSON.stringify(query)}
      treeId={treeId}
      initial={publicSnapshot(data.snapshot)}
      initialQuery={query}
      people={data.payload.persons
        .filter((p) => !p.isPlaceholder)
        .map((p) => ({ id: p.id, name: p.name, birth: p.birth }))}
    />
  );
}
