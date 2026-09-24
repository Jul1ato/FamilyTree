import { getSessionUser } from "@/lib/supabase/session-user";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authorizedThumbnail } from "@/lib/media/authorized-thumbnail";
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{photoId:string}>}){
 const {photoId}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(photoId))return new Response(null,{status:400});
 const {db,user}=await getSessionUser();if(!user)return new Response(null,{status:401});
 const {data,error}=await (db as unknown as SupabaseClient).from("album_photos").select("tree_id,preview_path").eq("id",photoId).maybeSingle();
 if(error||!data)return new Response(null,{status:404});
 if(new URL(req.url).searchParams.get("thumbnail")==="1"){
  const {data:revision,error:revisionError}=await db.rpc("get_tree_read_revision",{p_tree_id:data.tree_id});
  if(revisionError||!revision?.scope)return new Response(null,{status:403});
  try{
   const bytes=await authorizedThumbnail("album-photos",data.preview_path,user.id,revision.scope);
   return new Response(bytes,{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, no-store"}});
  }catch{return new Response(null,{status:503});}
 }
 const {data:signed,error:signError}=await serviceSupabase().storage.from("album-photos").createSignedUrl(data.preview_path,60);
 if(signError||!signed)return new Response(null,{status:503});
 return new Response(null,{status:302,headers:{Location:signed.signedUrl,"Cache-Control":"private, no-store"}});
}
