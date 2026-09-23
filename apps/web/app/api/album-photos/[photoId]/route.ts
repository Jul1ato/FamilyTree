import { getSessionUser } from "@/lib/supabase/session-user";
import { serviceSupabase } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
export const dynamic="force-dynamic";
export async function GET(_req:Request,{params}:{params:Promise<{photoId:string}>}){
 const {photoId}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(photoId))return new Response(null,{status:400});
 const {db,user}=await getSessionUser();if(!user)return new Response(null,{status:401});
 const {data,error}=await (db as unknown as SupabaseClient).from("album_photos").select("preview_path").eq("id",photoId).maybeSingle();
 if(error||!data)return new Response(null,{status:404});
 const {data:signed,error:signError}=await serviceSupabase().storage.from("album-photos").createSignedUrl(data.preview_path,60);
 if(signError||!signed)return new Response(null,{status:503});
 return new Response(null,{status:302,headers:{Location:signed.signedUrl,"Cache-Control":"private, no-store"}});
}
