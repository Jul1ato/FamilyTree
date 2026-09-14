import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSessionUser } from "@/lib/supabase/session-user";
import { treePayloadRateLimit } from "@/lib/ratelimit";
import { compactSourceList, parseSourceSearch } from "@/lib/sources/library";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest,{params}:{params:Promise<{treeId:string}>}){
 const {treeId}=await params;const sourceId=req.nextUrl.searchParams.get("source");
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(!uuid.test(treeId)||(sourceId&&!uuid.test(sourceId)))return NextResponse.json({error:"invalid_source_request"},{status:400});
 const {db:raw,user}=await getSessionUser();
 if(!user)return NextResponse.json({error:"unauthorized"},{status:401});
 if(!(await treePayloadRateLimit.limit(`sources:${user.id}`)).success)return NextResponse.json({error:"rate_limited"},{status:429});
 const parsed=parseSourceSearch(Object.fromEntries(req.nextUrl.searchParams));
 // This invoker RPC checks current membership/MFA and applies table RLS before
 // returning any source, hidden-person link or document metadata.
 const {data,error}=await (raw as unknown as SupabaseClient).rpc("get_tree_source_library",{
  p_tree:treeId,p_query:parsed.query,p_kind:parsed.kind,p_page:parsed.page,p_source:sourceId,p_people_page:parsed.peoplePage,
 });
 if(error)return NextResponse.json({error:error.code==="42501"?"forbidden":"sources_unavailable"},{status:error.code==="42501"?403:503});
 if(sourceId&&!data?.items?.length)return NextResponse.json({error:"source_not_found"},{status:404});
 return NextResponse.json(sourceId?data:compactSourceList(data),{headers:{"Cache-Control":"private, no-store"}});
}
