import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),rpc:vi.fn(),limit:vi.fn()}));
vi.mock("@/lib/supabase/session-user",()=>({getSessionUser:mocks.session}));
vi.mock("@/lib/ratelimit",()=>({treePayloadRateLimit:{limit:mocks.limit}}));
import {GET} from "@/app/api/trees/[treeId]/sources/route";
const tree="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const get=(query="")=>GET(new NextRequest(`https://example.test/api?${query}`),{params:Promise.resolve({treeId:tree})});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:"member"},db:{rpc:mocks.rpc}});mocks.limit.mockResolvedValue({success:true});mocks.rpc.mockResolvedValue({data:{items:[],total:0},error:null});});
it("uses the caller-scoped library RPC with bounded filters and pages",async()=>{
 const response=await get("q=%20archive%20&kind=documents&page=9999999");expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
 expect(response.headers.get("server-timing")).toMatch(/^auth;dur=[\d.]+, limiter;dur=[\d.]+, sources_supabase;dur=[\d.]+$/);
 expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("get_tree_source_library",{p_tree:tree,p_query:"archive",p_kind:"documents",p_page:100000,p_source:null,p_people_page:1});
});
it.each([401,403])("returns %s so the session cache clears inaccessible content",async status=>{
 if(status===401)mocks.session.mockResolvedValue({user:null});else mocks.rpc.mockResolvedValue({data:null,error:{code:"42501"}});
 expect((await get()).status).toBe(status);
 if(status===401)expect(mocks.rpc).not.toHaveBeenCalled();
});
it("retains the source-not-found response for inaccessible or missing details",async()=>{
 expect((await get("source=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")).status).toBe(404);
});

it("sends only the three card names while details retain full citations",async()=>{
 const people=Array.from({length:12},(_,i)=>({id:String(i),name:`Synthetic ${i}`,citation:"Long linked evidence"}));
 const source={id:"source",people,peopleCount:50};mocks.rpc.mockResolvedValue({data:{items:[source],total:1},error:null});
 const list=await(await get()).json();expect(list.items[0].people).toHaveLength(3);expect(list.items[0].people[0].citation).toBe("");expect(list.items[0].peopleCount).toBe(50);
 const details=await(await get("source=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")).json();expect(details.items[0].people).toEqual(people);
});
