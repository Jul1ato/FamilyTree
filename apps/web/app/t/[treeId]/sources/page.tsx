import { SourcesLoader } from "@/components/sources/SourcesLoader";
import { loadSourceLibrary } from "@/lib/sources/server";
export default async function SourcesPage({params,searchParams}:{params:Promise<{treeId:string}>;searchParams:Promise<{q?:string;kind?:string;page?:string}>}){
 const {treeId}=await params;
 const search=await searchParams;
 const bootstrap=await loadSourceLibrary(treeId,search);
 return <SourcesLoader treeId={treeId} search={search} bootstrap={bootstrap}/>;
}
