import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ verify: vi.fn(), send: vi.fn(), profile: vi.fn() }));
vi.mock("standardwebhooks", () => ({ Webhook: class { verify = mock.verify; } }));
vi.mock("resend", () => ({ Resend: class { emails = { send: mock.send }; } }));
vi.mock("@/lib/supabase/service", () => ({ serviceSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mock.profile }) }) }) }) }));
import { POST } from "@/app/api/auth/send-email/route";
const payload = (action = "recovery", metadata: unknown = "en") => ({ user: { id: "user", email: "member@example.test", user_metadata: { locale: metadata } }, email_data: { email_action_type: action, token: "123456", token_hash: "original-token", redirect_to: "https://app.stamboom.xyz/auth/callback?next=%2Fauth%2Freset", site_url: "https://app.stamboom.xyz" } });
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("AUTH_HOOK_SECRET", "test"); vi.stubEnv("RESEND_API_KEY", "test");
  mock.verify.mockReturnValue(payload()); mock.profile.mockResolvedValue({ data: { locale: "pl" } }); mock.send.mockResolvedValue({ error: null });
});
it("uses the saved Polish preference for recovery, keeping the verification token and reset destination", async () => {
  expect((await POST(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(200);
  const sent = mock.send.mock.calls[0][0];
  expect(sent.subject).toContain("Zresetuj hasło"); expect(sent.html).toContain('lang="pl"');
  expect(sent.text).toContain("original-token"); expect(sent.text).toContain("%2Fauth%2Freset");
});
it("uses Polish signup metadata even before a profile exists", async () => {
  mock.verify.mockReturnValue(payload("signup", "pl"));
  mock.profile.mockResolvedValue({ data: null });
  expect((await POST(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(200);
  expect(mock.send.mock.calls[0][0].subject).toContain("potwierdź adres e-mail");
  expect(mock.profile).not.toHaveBeenCalled();
});
it("still sends a Dutch fallback email if preference lookup fails", async () => {
  mock.profile.mockRejectedValue(new Error("offline"));
  expect((await POST(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(200);
  expect(mock.send.mock.calls[0][0].subject).toContain("Wachtwoord");
});
it("preserves webhook signature checks", async () => {
  mock.verify.mockImplementation(() => { throw new Error("invalid signature"); });
  expect((await POST(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(401);
  expect(mock.send).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllEnvs());
