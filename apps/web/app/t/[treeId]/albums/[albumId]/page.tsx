import {AlbumsView} from "@/components/albums/AlbumsView";
import {readAlbums} from "@/lib/albums/server";
import {notFound} from "next/navigation";
export default async function Page({params}:{params:Promise<{treeId:string;albumId:string}>}){
 const {treeId,albumId}=await params;if(!/^[0-9a-f-]{36}$/i.test(albumId))notFound();
 const r=await readAlbums(treeId,albumId,null,1);if(r.error?.code==="42501"||!r.error&&!r.data?.items?.length)notFound();
 return <AlbumsView treeId={treeId} albumId={albumId} bootstrap={{userId:r.user?.id||"",readAt:r.readAt,data:r.error?null:r.data}}/>;
}
