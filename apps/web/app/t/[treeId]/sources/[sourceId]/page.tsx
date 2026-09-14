import { notFound } from "next/navigation";
import { loadSourceLibrary } from "@/lib/sources/server";
import { SourceDetails } from "@/components/sources/SourcesWorkspace";
export default async function SourcePage({params,searchParams}:{params:Promise<{treeId:string;sourceId:string}>;searchParams:Promise<{peoplePage?:string}>}){
  const {treeId,sourceId}=await params;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceId))notFound();
  const result=await loadSourceLibrary(treeId,await searchParams,sourceId);
  if(!result.failed && !result.data?.items.length)notFound();
  return <SourceDetails treeId={treeId} sourceId={sourceId} data={result.data} failed={result.failed}/>;
}
