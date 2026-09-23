import "server-only";
import { getSessionUser } from "@/lib/supabase/session-user";
import type { SupabaseClient } from "@supabase/supabase-js";
export async function readAlbums(treeId:string,albumId:string|null,personId:string|null,page:number){
 const {db,user}=await getSessionUser();
 if(!user)return {readAt:Date.now(),user:null,data:null,error:{code:"42501"}};
 const {data,error}=await (db as unknown as SupabaseClient).rpc("get_family_albums",{p_tree:treeId,p_album:albumId,p_person:personId,p_page:page});
 return {user,data,error,readAt:Date.now()};
}
