import {beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({session:vi.fn(),rpc:vi.fn(),limit:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next/navigation",()=>({notFound:()=>{throw new Error("not_found");}}));
vi.mock("@/lib/supabase/session-user",()=>({getSessionUser:mocks.session}));
vi.mock("@/lib/ratelimit",()=>({treePayloadRateLimit:{limit:mocks.limit}}));
import {loadSourceLibrary} from "@/lib/sources/server";
const people=Array.from({length:12},(_,i)=>({id:String(i),name:`Person ${i}`,citation:"Evidence"}));
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:"member"},db:{rpc:mocks.rpc}});mocks.limit.mockResolvedValue({success:true});mocks.rpc.mockResolvedValue({data:{items:[{id:"source",people,peopleCount:50}],total:1},error:null});});
it("bootstraps compact authorized cards and keeps full citations for a detail",async()=>{
 const result=await loadSourceLibrary("tree",{q:" archive ",page:"9999999"});
 expect(mocks.limit).toHaveBeenCalledWith("sources:member");
 expect(mocks.rpc).toHaveBeenCalledWith("get_tree_source_library",{p_tree:"tree",p_query:"archive",p_kind:"all",p_page:100000,p_source:null,p_people_page:1});
 expect(result).toMatchObject({userId:"member",treeId:"tree",sourceId:null,failed:false});
 expect(result.data?.items[0].people).toHaveLength(3);expect(result.data?.items[0].people[0].citation).toBe("");
 expect(result.readAt).toBeLessThanOrEqual(Date.now());
 expect((await loadSourceLibrary("tree",{},"source")).data?.items[0].people).toEqual(people);
});
it.each(["signed-out","forbidden","missing"])("does not render private source data when %s",async reason=>{
 if(reason==="signed-out")mocks.session.mockResolvedValue({user:null});
 if(reason==="forbidden")mocks.rpc.mockResolvedValue({data:null,error:{code:"42501"}});
 if(reason==="missing")mocks.rpc.mockResolvedValue({data:{items:[]},error:null});
 await expect(loadSourceLibrary("tree",{},"source")).rejects.toThrow("not_found");
 if(reason==="signed-out")expect(mocks.rpc).not.toHaveBeenCalled();
});
it.each(["rate-limit","database"])("returns a retryable empty bootstrap on %s failure",async reason=>{
 if(reason==="rate-limit")mocks.limit.mockResolvedValue({success:false});
 else mocks.rpc.mockResolvedValue({data:null,error:{code:"08006"}});
 expect(await loadSourceLibrary("tree",{})).toMatchObject({failed:true,data:null});
 if(reason==="rate-limit")expect(mocks.rpc).not.toHaveBeenCalled();
});
