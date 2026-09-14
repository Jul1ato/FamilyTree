import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),member:vi.fn(),from:vi.fn(),rpc:vi.fn(),sign:vi.fn(),cache:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createSupabaseServerClient:async()=>({auth:{getSession:mocks.session},from:mocks.from,rpc:mocks.rpc})}));
vi.mock("@/lib/supabase/ensure-session",()=>({ensureFreshSession:vi.fn()}));
vi.mock("@/lib/auth/member-gate",()=>({isTreeMember:mocks.member}));
vi.mock("@/lib/supabase/service",()=>({serviceSupabase:()=>({storage:{from:()=>({createSignedUrl:mocks.sign})}})}));
vi.mock("next/cache",()=>({unstable_cache:mocks.cache}));
import {GET} from "@/app/api/photos/[...path]/route";
const tree="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",person="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const get=()=>GET(new NextRequest(`https://example.test/api/photos/${tree}/${person}/image.jpg?thumbnail=1`),{params:Promise.resolve({path:[tree,person,"image.jpg"]})});
beforeEach(()=>{
 vi.clearAllMocks();mocks.session.mockResolvedValue({data:{session:{user:{id:"member"}}}});mocks.member.mockResolvedValue(true);
 mocks.from.mockImplementation(()=>({select:()=>({eq:()=>({eq:()=>({maybeSingle:async()=>({data:{id:"photo"}})})})})}));
 mocks.rpc.mockResolvedValue({data:{scope:"viewer:3"},error:null});
 mocks.cache.mockReturnValue(async()=>Buffer.from("cached JPEG fixture").toString("base64"));
});
it("reuses authorized thumbnail bytes without creating another storage URL",async()=>{
 const response=await get();expect(response.status).toBe(200);
 expect(await response.text()).toBe("cached JPEG fixture");
 expect(mocks.member).toHaveBeenCalledWith(tree,"member");expect(mocks.from).toHaveBeenCalledWith("person_photos");
 expect(mocks.rpc).toHaveBeenCalledWith("get_tree_read_revision",{p_tree_id:tree});
 expect(mocks.cache).toHaveBeenCalledWith(expect.any(Function),["authorized-thumbnail-v1","person-photos","member","viewer:3",`${tree}/${person}/image.jpg`],{revalidate:300});
 expect(mocks.sign).not.toHaveBeenCalled();expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("does not consult cached bytes after membership is revoked",async()=>{
 mocks.member.mockResolvedValue(false);expect((await get()).status).toBe(404);expect(mocks.cache).not.toHaveBeenCalled();expect(mocks.sign).not.toHaveBeenCalled();
});
it("does not consult cached bytes when the photo is no longer visible",async()=>{
 mocks.from.mockImplementation(()=>({select:()=>({eq:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})})}));
 expect((await get()).status).toBe(404);expect(mocks.cache).not.toHaveBeenCalled();
});
