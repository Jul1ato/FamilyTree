import { SourcesLoader } from "@/components/sources/SourcesLoader";
export default async function SourcesPage({params,searchParams}:{params:Promise<{treeId:string}>;searchParams:Promise<{q?:string;kind?:string;page?:string}>}){
 const {treeId}=await params;
 return <SourcesLoader treeId={treeId} search={await searchParams}/>;
}
