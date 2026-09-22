import { notFound } from "next/navigation";
import { SourcesLoader } from "@/components/sources/SourcesLoader";
import { loadSourceLibrary } from "@/lib/sources/server";
export default async function SourcePage({params,searchParams}:{params:Promise<{treeId:string;sourceId:string}>;searchParams:Promise<{peoplePage?:string}>}){
 const {treeId,sourceId}=await params;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceId))notFound();
 const search=await searchParams;
 const bootstrap=await loadSourceLibrary(treeId,search,sourceId);
 return <SourcesLoader treeId={treeId} sourceId={sourceId} search={search} bootstrap={bootstrap}/>;
}
