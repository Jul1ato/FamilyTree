// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
vi.mock("@/lib/i18n/context",()=>({useLocale:()=>({locale:"en"})}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()})}));
vi.mock("next/link",()=>({default:({prefetch:_prefetch,...props}:React.ComponentProps<"a"> & {prefetch?:boolean})=><a {...props}/> }));
vi.mock("@/lib/supabase/client",()=>({createSupabaseBrowserClient:()=>({auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe:()=>{}}}})}})}));
vi.mock("@/lib/tree/cache",()=>({authorizeTreeCache:()=>()=>{},clearTreeCacheSession:vi.fn(),deleteTreePayload:vi.fn()}));
import {QueryProvider} from "@/lib/query/provider";
import {SourcesLoader} from "@/components/sources/SourcesLoader";
let sequence=0;
const data={items:[{id:"source",title:"Synthetic source",citation:"Synthetic citation",kind:"references",url:null,mime:null,storagePath:null,peopleCount:0,people:[]}],total:1,page:1,pageSize:36,peoplePage:1,peoplePageSize:12};
function open(user:string){return render(<QueryProvider scope={{userId:user,treeId:"tree",accessScope:"viewer:1"}}><SourcesLoader treeId="tree" search={{}}/></QueryProvider>);}
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
it("reuses a fresh library on return and preserves an unsubmitted search",async()=>{
 const user=`sources-${sequence++}`,fetcher=vi.fn().mockResolvedValue(Response.json(data));vi.stubGlobal("fetch",fetcher);
 const first=open(user);await screen.findByRole("heading",{name:"Synthetic source"});
 fireEvent.change(screen.getByRole("textbox",{name:"Search sources"}),{target:{value:"Unsubmitted search"}});first.unmount();
 open(user);await screen.findByRole("heading",{name:"Synthetic source"});
 expect((screen.getByRole("textbox",{name:"Search sources"}) as HTMLInputElement).value).toBe("Unsubmitted search");
 expect(fetcher).toHaveBeenCalledTimes(1);
});
it("retains source cards and search input when an expired refresh fails",async()=>{
 let now=100000;vi.spyOn(Date,"now").mockImplementation(()=>now);
 const user=`sources-${sequence++}`,fetcher=vi.fn().mockResolvedValueOnce(Response.json(data)).mockRejectedValue(new Error("offline"));vi.stubGlobal("fetch",fetcher);
 const first=open(user);await screen.findByRole("heading",{name:"Synthetic source"});fireEvent.change(screen.getByRole("textbox",{name:"Search sources"}),{target:{value:"Draft"}});first.unmount();now+=31000;
 open(user);await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));await screen.findByRole("button",{name:"Try again"});
 expect(screen.getByRole("heading",{name:"Synthetic source"})).toBeTruthy();expect((screen.getByRole("textbox",{name:"Search sources"}) as HTMLInputElement).value).toBe("Draft");
});
it("clears retained source content when the current permission check fails",async()=>{
 let now=100000;vi.spyOn(Date,"now").mockImplementation(()=>now);
 const user=`sources-${sequence++}`,fetcher=vi.fn().mockResolvedValueOnce(Response.json(data)).mockResolvedValue(new Response("{}",{status:403}));vi.stubGlobal("fetch",fetcher);
 const first=open(user);await screen.findByRole("heading",{name:"Synthetic source"});first.unmount();now+=31000;
 open(user);await screen.findByRole("alert");expect(screen.queryByRole("heading",{name:"Synthetic source"})).toBeNull();
});

it("refreshes the library after a source save without discarding the search draft",async()=>{
 const user=`sources-${sequence++}`,fetcher=vi.fn().mockImplementation(async()=>Response.json(data));vi.stubGlobal("fetch",fetcher);
 open(user);await screen.findByRole("heading",{name:"Synthetic source"});fireEvent.change(screen.getByRole("textbox",{name:"Search sources"}),{target:{value:"Draft"}});
 window.dispatchEvent(new CustomEvent("sources-changed",{detail:{treeId:"tree"}}));
 await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));expect((screen.getByRole("textbox",{name:"Search sources"}) as HTMLInputElement).value).toBe("Draft");
});
