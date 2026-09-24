import {AlbumsView} from "@/components/albums/AlbumsView";
import {readAlbums} from "@/lib/albums/server";
import {notFound} from "next/navigation";
export default async function Page({params,searchParams}:{params:Promise<{treeId:string}>;searchParams:Promise<{page?:string}>}){
 const {treeId}=await params,s=await searchParams,page=Math.max(1,Math.min(10000,parseInt(s.page||"1")||1));
 const r=await readAlbums(treeId,null,null,page);if(r.error?.code==="42501")notFound();
 return <AlbumsView treeId={treeId} page={page} bootstrap={{userId:r.user?.id||"",readAt:r.readAt,data:r.error?null:r.data}}/>;
}
