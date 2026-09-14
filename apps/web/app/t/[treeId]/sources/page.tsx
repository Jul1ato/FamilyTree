import { loadSourceLibrary } from "@/lib/sources/server";
import { SourcesWorkspace } from "@/components/sources/SourcesWorkspace";
export default async function SourcesPage({params,searchParams}:{params:Promise<{treeId:string}>;searchParams:Promise<{q?:string;kind?:string;page?:string}>}){
  const {treeId}=await params;const result=await loadSourceLibrary(treeId,await searchParams);
  return <SourcesWorkspace key={`${result.query}-${result.kind}-${result.page}`} treeId={treeId} {...result}/>;
}
