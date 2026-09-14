import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const { session, limit, rpc, from } = vi.hoisted(() => ({ session: vi.fn(), limit: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/session-user", () => ({ getSessionUser: session }));
vi.mock("@/lib/ratelimit", () => ({ personReadRateLimit: { limit } }));
import { GET } from "@/app/api/persons/[personId]/sources/route";
const personId = "cccccccc-0000-4000-8000-000000000001";
const request = () => GET(new NextRequest(`https://app.stamboom.xyz/api/persons/${personId}/sources`), { params: Promise.resolve({ personId }) });
beforeEach(() => { vi.clearAllMocks(); limit.mockResolvedValue({success:true}); session.mockResolvedValue({user:{id:"owner"},db:{rpc,from}}); });
it("does not query sources without a signed-in user", async () => {
  session.mockResolvedValue({user:null});
  expect((await request()).status).toBe(401);
  expect(from).not.toHaveBeenCalled();
});
it("does not disclose hidden or inaccessible person citations", async () => {
  rpc.mockResolvedValue({data:false,error:null});
  expect(await (await request()).json()).toEqual({sources:[]});
  expect(from).not.toHaveBeenCalled();
});
it("returns citations only after the person visibility check", async () => {
  rpc.mockResolvedValue({data:true,error:null});
  const eq = vi.fn().mockResolvedValue({data:[{note:"p.8",source:{title:"Ruben",url:"https://example.com"}}],error:null});
  from.mockImplementation(table => table === "persons" ? {select:()=>({eq:()=>({maybeSingle:async()=>({data:{research_notes:"Conflicting dates",updated_at:"version"},error:null})})})} : {select:()=>({eq})});
  const response = await request();
  expect(eq).toHaveBeenCalledWith("person_id",personId);
  const body=await response.json();
  expect(body.sources).toHaveLength(1);
  expect(body.researchNotes).toBe("Conflicting dates");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
