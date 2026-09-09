import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("@/lib/collaboration/delivery", () => ({
  deliverCollaboration: vi.fn(),
}));
import { explainedMutation } from "@/lib/collaboration/mutation";
import { ExplanationSchema } from "@/lib/collaboration/types";
const operationId = "bbbbbbbb-0000-4000-8000-000000000001";
describe("atomic explanation writes", () => {
  it("uses an explicit operation ID and exact mutation payload", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { rows: [{ id: "person" }], discussionId: operationId },
      error: null,
    });
    const result = await explainedMutation(
      { rpc } as unknown as SupabaseClient,
      "tree",
      "person.delete",
      { id: "person" },
      { operationId, body: "Duplicate", sourceUrl: "" },
    );
    expect(rpc).toHaveBeenCalledWith("collaboration_mutate", {
      p_tree: "tree",
      p_operation: operationId,
      p_kind: "person.delete",
      p_payload: { id: "person" },
      p_explanation: { body: "Duplicate", sourceUrl: "" },
    });
    expect(result.count).toBe(1);
    expect(result.discussionId).toBe(operationId);
  });
  it("does not write when explanation validation fails", async () => {
    const rpc = vi.fn();
    const result = await explainedMutation(
      { rpc } as unknown as SupabaseClient,
      "tree",
      "person.delete",
      { id: "person" },
      { operationId, body: "Duplicate", sourceUrl: "javascript:alert(1)" },
    );
    expect(result.error).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("accepts no explanation text while rejecting unsafe sources and oversized text", () => {
    expect(ExplanationSchema.safeParse({ operationId }).success).toBe(true);
    for (const sourceUrl of [
      "data:text/html,x",
      "file:///tmp/file",
      "javascript:alert(1)",
    ])
      expect(
        ExplanationSchema.safeParse({ operationId, sourceUrl }).success,
      ).toBe(false);
    expect(
      ExplanationSchema.safeParse({ operationId, body: "x".repeat(4001) })
        .success,
    ).toBe(false);
  });
  it("does not invent success when the transaction fails", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "42501", message: "denied" },
    });
    const result = await explainedMutation(
      { rpc } as unknown as SupabaseClient,
      "tree",
      "person.delete",
      { id: "person" },
      { operationId, body: "", sourceUrl: "" },
    );
    expect(result.count).toBe(0);
    expect(result.discussionId).toBeUndefined();
    expect(result.error?.code).toBe("42501");
  });
});
