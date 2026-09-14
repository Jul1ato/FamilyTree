import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("next/cache",()=>({unstable_cache:(fn:unknown)=>fn}));
vi.mock("@/lib/supabase/server",()=>({createSupabaseServerClient:vi.fn()}));
vi.mock("@/lib/supabase/service",()=>({serviceSupabase:vi.fn()}));
import { fetchTreePayloadIfChanged } from "../fetch";
function client(version:string, snapshotVersion=version) {
  const rpc=vi.fn(async(name:string)=>({data:name==='get_tree_version'?version:{version:snapshotVersion,payload:{persons:[],relations:[]}},error:null}));
  return {rpc,db:{rpc} as unknown as SupabaseClient};
}
it("replaces a legacy version then returns unchanged without a payload read",async()=>{
  const {rpc,db}=client('v2:7:2');
  expect(await fetchTreePayloadIfChanged(db,'tree','legacy-md5')).toEqual({version:'v2:7:2',payload:{persons:[],relations:[]}});
  rpc.mockClear();
  expect(await fetchTreePayloadIfChanged(db,'tree','v2:7:2')).toEqual({version:'v2:7:2',payload:null});
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("uses the payload snapshot's revision when an edit races the first version check",async()=>{
  const {db}=client('v2:7:2','v2:8:2');
  expect((await fetchTreePayloadIfChanged(db,'tree','v2:6:2')).version).toBe('v2:8:2');
});
it("never treats a hidden-inclusive request as unchanged",async()=>{
  const {rpc,db}=client('v2:7:2');
  expect((await fetchTreePayloadIfChanged(db,'tree','v2:7:2',true)).payload).not.toBeNull();
  expect(rpc).toHaveBeenCalledWith('get_tree_payload_snapshot',{p_tree_id:'tree',p_include_hidden:true});
});
it("propagates missing revisions and access denial instead of an unchanged result",async()=>{
  const rpc=vi.fn().mockResolvedValue({data:null,error:{code:'PT403'}});
  await expect(fetchTreePayloadIfChanged({rpc} as unknown as SupabaseClient,'tree','v2:7:2')).rejects.toEqual({code:'PT403'});
  expect(rpc).toHaveBeenCalledTimes(1);
});
