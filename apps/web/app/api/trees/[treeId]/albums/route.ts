import {readAlbums} from "@/lib/albums/server";
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{treeId:string}>}){
 const {treeId}=await params,q=new URL(req.url).searchParams;
 const album=q.get("album"),person=q.get("person"),page=Math.max(1,Math.min(10000,parseInt(q.get("page")||"1")||1));
 if([treeId,album,person].some(id=>id!==null&&!/^[0-9a-f-]{36}$/i.test(id)))return Response.json({error:"invalid_id"},{status:400});
 const r=await readAlbums(treeId,album,person,page);
 if(r.error)return Response.json({error:"unavailable"},{status:r.error.code==="42501"?403:500});
 return Response.json(r.data,{headers:{"Cache-Control":"private, no-store"}});
}
