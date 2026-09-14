import { beforeEach, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({session:vi.fn(),rpc:vi.fn(),limit:vi.fn(),from:vi.fn()}));
vi.mock("@/lib/supabase/session-user",()=>({requireVerifiedUser:mocks.session}));
vi.mock("@/lib/ratelimit",()=>({recordScanUploadRateLimit:{limit:mocks.limit}}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
import {savePersonResearch} from "@/app/t/[treeId]/records/source-actions";
const input={treeId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",personId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",operationId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",expectedUpdatedAt:"2026-09-14T00:00:00Z",notes:"Synthetic research",explanation:"Synthetic test"};
beforeEach(()=>{vi.clearAllMocks();mocks.limit.mockResolvedValue({success:true});mocks.session.mockResolvedValue({user:{id:"member"},db:{rpc:mocks.rpc,from:mocks.from}});});
it.each(["PT409","40001"])("surfaces a %s conflict without repeating the write",async code=>{
  mocks.rpc.mockResolvedValue({data:null,error:{code}});
  expect(await savePersonResearch(input)).toEqual({ok:false,message:"This person changed. Reload the research before saving."});
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("save_person_research",expect.objectContaining({p_operation:input.operationId,p_expected_updated_at:input.expectedUpdatedAt}));
  expect(mocks.from).not.toHaveBeenCalled();
});
