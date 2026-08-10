import { describe, it, expect, vi, beforeEach } from "vitest";

// createBranchShare / sendShareEmail / createInvite's email dispatch —
// the server-action half of the sharing overhaul. Minting is already
// exercised indirectly through the component tests; what's worth
// covering here directly is the stuff a component test can't see: the
// schema's own validation, and that a "send" click really does end in a
// sendEmail() call carrying the link that was actually minted, not some
// other one.

const getSession = vi.fn();
const membersFrom = vi.fn();
const svFrom = vi.fn();
const shareEmailLimit = vi.fn();
const inviteLimit = vi.fn();
const requireMfaStepUp = vi.fn();
const sendEmail = vi.fn();
const render = vi.fn(async (el: { props: unknown }) => JSON.stringify(el.props));

vi.mock("@/lib/supabase/session-user", () => ({
  requireVerifiedUser: async () => ({
    db: { from: membersFrom },
    user: { id: "user-1", email: "owner@example.test" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ from: membersFrom }),
}));
vi.mock("@/lib/supabase/service", () => ({
  serviceSupabase: () => ({ from: svFrom }),
}));
vi.mock("@/lib/auth/mfa-stepup", () => ({ requireMfaStepUp }));
vi.mock("@/lib/auth/member-perms", () => ({
  canManageMembers: (role: string) => role === "owner" || role === "admin",
}));
vi.mock("@/lib/ratelimit", () => ({
  inviteRateLimit: { limit: inviteLimit },
  shareEmailRateLimit: { limit: shareEmailLimit },
}));
vi.mock("@/lib/app-origin", () => ({ appOrigin: async () => "https://example.test" }));
vi.mock("@/lib/i18n/server", () => ({
  getLocale: async () => "en",
  getTSafe: async () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
vi.mock("@/lib/i18n/role-label", () => ({
  treeRoleLabel: (t: (k: string) => string, role: string) => t(`role:${role}`),
}));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("@react-email/render", () => ({ render }));
vi.mock("@/emails/ShareLinkEmail", () => ({ default: () => null }));
vi.mock("@/lib/logger", () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("next/cache", () => ({ revalidateTag: () => {}, revalidatePath: () => {} }));

// A chainable PostgREST-shaped stub: every builder method returns
// itself, and the terminal call resolves to the fixed row given.
function chain(data: unknown) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    is: () => obj,
    order: () => obj,
    maybeSingle: async () => ({ data, error: null }),
  };
  return obj;
}

const TREE = "11111111-1111-4111-8111-111111111111";
const ROOT = "22222222-2222-4222-8222-222222222222";
const SHARE_ID = "33333333-3333-4333-8333-333333333333";

function allowEverything() {
  membersFrom.mockImplementation((table: string) => {
    if (table === "memberships") return chain({ role: "owner" });
    return chain(null);
  });
  svFrom.mockImplementation((table: string) => {
    if (table === "trees") return chain({ owner_id: "user-1", name: "De Groot family" });
    if (table === "branch_shares") return chain({ id: SHARE_ID, code: "c".repeat(64) });
    if (table === "persons") return chain({ id: ROOT, name: "Jan" });
    return chain(null);
  });
  requireMfaStepUp.mockResolvedValue({ ok: true });
  shareEmailLimit.mockResolvedValue({ success: true });
  inviteLimit.mockResolvedValue({ success: true });
  sendEmail.mockResolvedValue({ sent: true, id: "email-1" });
}

beforeEach(() => {
  vi.clearAllMocks();
  allowEverything();
});

describe("CreateBranchShareSchema", () => {
  it("accepts a well-formed set of scope options", async () => {
    const { CreateBranchShareSchema } = await import("@/lib/validation/schemas");
    const result = CreateBranchShareSchema.safeParse({
      treeId: TREE,
      rootPersonId: ROOT,
      mode: "production",
      gensUp: 6,
      gensDown: 6,
      showNotes: false,
      showPhotos: true,
    });
    expect(result.success).toBe(true);
  });

  it("rejects a mode outside the five-value allow-list", async () => {
    const { CreateBranchShareSchema } = await import("@/lib/validation/schemas");
    const result = CreateBranchShareSchema.safeParse({
      treeId: TREE,
      rootPersonId: ROOT,
      mode: "made-up-mode",
      gensUp: 6,
      gensDown: 6,
      showNotes: false,
      showPhotos: true,
    });
    expect(result.success).toBe(false);
  });

  it("rejects generations outside the viewer's own slider bounds", async () => {
    const { CreateBranchShareSchema } = await import("@/lib/validation/schemas");
    for (const bad of [
      { gensUp: 0, gensDown: 6 },
      { gensUp: 20, gensDown: 6 },
      { gensUp: 6, gensDown: 0 },
      { gensUp: 6, gensDown: 7 },
    ]) {
      const result = CreateBranchShareSchema.safeParse({
        treeId: TREE,
        rootPersonId: ROOT,
        mode: "production",
        showNotes: false,
        showPhotos: true,
        ...bad,
      });
      expect(result.success, JSON.stringify(bad)).toBe(false);
    }
  });
});

async function callSendShareEmail(email = "cousin@example.test") {
  const { sendShareEmail } = await import("@/app/t/[treeId]/members/actions");
  return sendShareEmail(TREE, SHARE_ID, email);
}

describe("sendShareEmail", () => {
  it("emails the link that was actually minted, not a guessed one", async () => {
    const res = await callSendShareEmail();
    expect(res).toEqual({ ok: true, emailSent: true });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const call = sendEmail.mock.calls[0][0];
    expect(call.to).toBe("cousin@example.test");
    expect(call.html).toContain(`https://example.test/share/${"c".repeat(64)}`);
  });

  it("surfaces emailSent:false when the provider send fails, without erroring the action", async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: "failed" });
    const res = await callSendShareEmail();
    expect(res).toEqual({ ok: true, emailSent: false });
  });

  it("refuses on its own rate limit before ever calling sendEmail", async () => {
    shareEmailLimit.mockResolvedValue({ success: false });
    const res = await callSendShareEmail();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe("rate_limited");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("404s uniformly when the share was withdrawn or never existed", async () => {
    svFrom.mockImplementation((table: string) => {
      if (table === "branch_shares") return chain(null);
      return chain({ owner_id: "user-1", name: "De Groot family" });
    });
    const res = await callSendShareEmail();
    expect(res.ok).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("rejects a malformed email before touching the database", async () => {
    const res = await callSendShareEmail("not-an-email");
    expect(res.ok).toBe(false);
    expect(svFrom).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("createInvite email dispatch", () => {
  // tree_invites is written via the SERVICE client (sv), not the
  // session-scoped one — matching createInvite's own "service role after
  // the manager check" comment. membership_audit goes through the
  // session-scoped client, same as the manager gate's own reads.
  function mockInviteInsert() {
    svFrom.mockImplementation((table: string) => {
      if (table === "trees") return chain({ owner_id: "user-1", name: "De Groot family" });
      if (table === "tree_invites") {
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: { id: "invite-1", expires_at: "2026-08-15T00:00:00Z" },
                error: null,
              }),
            }),
          }),
        };
      }
      return chain(null);
    });
    membersFrom.mockImplementation((table: string) => {
      if (table === "memberships") return chain({ role: "owner" });
      if (table === "membership_audit") return { insert: () => Promise.resolve({ error: null }) };
      return chain(null);
    });
  }

  async function callCreateInvite(sendByEmail: boolean, email?: string) {
    const { createInvite } = await import("@/app/t/[treeId]/members/actions");
    return createInvite(TREE, "viewer", email, sendByEmail);
  }

  it("mints without emailing when sendByEmail is not requested", async () => {
    mockInviteInsert();
    const res = await callCreateInvite(false, "cousin@example.test");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.emailSent).toBeUndefined();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("mints and emails in one call when sendByEmail is requested", async () => {
    mockInviteInsert();
    const res = await callCreateInvite(true, "cousin@example.test");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.emailSent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toBe("cousin@example.test");
  });

  it("does not dispatch email when sendByEmail is set but no address was given", async () => {
    mockInviteInsert();
    const res = await callCreateInvite(true, undefined);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.emailSent).toBeUndefined();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
