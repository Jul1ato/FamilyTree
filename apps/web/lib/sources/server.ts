import "server-only";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMembershipRole } from "@/lib/auth/membership-role";
import { parseSourceSearch, type SourceLibrary } from "./library";
export async function loadSourceLibrary(treeId:string,search:{q?:string;kind?:string;page?:string;peoplePage?:string},sourceId?:string){
  const parsed=parseSourceSearch(search);
  const db=await createSupabaseServerClient() as unknown as SupabaseClient;
  const {data:{user}}=await db.auth.getUser();
  if(!user || !(await getMembershipRole(treeId,user.id)))notFound();
  const {data,error}=await db.rpc("get_tree_source_library",{p_tree:treeId,p_query:parsed.query,p_kind:parsed.kind,
    p_page:parsed.page,p_source:sourceId ?? null,p_people_page:parsed.peoplePage});
  return {data:data as SourceLibrary|null,failed:!!error,...parsed};
}
