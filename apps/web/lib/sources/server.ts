import "server-only";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSessionUser } from "@/lib/supabase/session-user";
import { treePayloadRateLimit } from "@/lib/ratelimit";
import { compactSourceList, parseSourceSearch, type SourceBootstrap, type SourceLibrary } from "./library";
export async function loadSourceLibrary(treeId:string,search:{q?:string;kind?:string;page?:string;peoplePage?:string},sourceId?:string){
  const parsed=parseSourceSearch(search);
  const {db,user}=await getSessionUser();
  if(!user)notFound();
  const bootstrap:SourceBootstrap={userId:user.id,treeId,sourceId:sourceId??null,readAt:Date.now(),data:null,failed:true};
  if(!(await treePayloadRateLimit.limit(`sources:${user.id}`)).success)return bootstrap;
  // The same caller-owned RPC as the API validates membership/MFA and RLS.
  // Source cards can therefore arrive in the first HTML without an additional
  // browser data request after JavaScript and hydration have completed.
  const {data,error}=await (db as unknown as SupabaseClient).rpc("get_tree_source_library",{p_tree:treeId,p_query:parsed.query,p_kind:parsed.kind,
    p_page:parsed.page,p_source:sourceId ?? null,p_people_page:parsed.peoplePage});
  if(error?.code==="42501" || (!error&&sourceId&&!data?.items?.length))notFound();
  if(error || !data)return bootstrap;
  return {...bootstrap,readAt:Date.now(),failed:false,data:sourceId?data as SourceLibrary:compactSourceList(data as SourceLibrary)};
}
