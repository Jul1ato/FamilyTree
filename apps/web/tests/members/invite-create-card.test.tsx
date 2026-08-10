// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

// InviteCreateCard is the invite half of "Share", lifted out of
// MembersManager so the viewer's Share dialog can mount the identical
// card. The one rule worth protecting here: only the tree owner may
// mint an admin invite (server-enforced too, but the option shouldn't
// even be offered to an admin actor).

const createInvite = vi.fn();

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
vi.mock("@/app/t/[treeId]/members/actions", () => ({ createInvite }));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
});

describe("InviteCreateCard role options", () => {
  it("hides the admin option for a non-owner actor", async () => {
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="admin" />);

    fireEvent.click(screen.getByRole("button", { name: "roleLabel" }));
    expect(screen.queryByText("roleAdmin")).toBeNull();
  });

  it("shows the admin option for the owner", async () => {
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="owner" />);

    fireEvent.click(screen.getByRole("button", { name: "roleLabel" }));
    expect(screen.getByText("roleAdmin")).toBeTruthy();
  });
});

describe("InviteCreateCard create flow", () => {
  it("fires onCreated with the created invite and shows the link", async () => {
    createInvite.mockResolvedValue({
      ok: true,
      id: "i1",
      code: "abc123",
      url: "https://example.com/invite/abc123",
      role: "viewer",
      expiresAt: "2026-08-12T00:00:00Z",
    });
    const onCreated = vi.fn();
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="owner" onCreated={onCreated} />);

    fireEvent.click(screen.getByText("createLink"));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    // No email typed — sendByEmail is forced off regardless of the
    // (disabled) checkbox's own checked state.
    expect(createInvite).toHaveBeenCalledWith("t1", "viewer", undefined, false);
    expect(onCreated).toHaveBeenCalledWith({
      id: "i1",
      code: "abc123",
      url: "https://example.com/invite/abc123",
      role: "viewer",
      expiresAt: "2026-08-12T00:00:00Z",
    });
    expect(document.body.textContent).toContain("https://example.com/invite/abc123");
  });

  it("passes sendByEmail once an address is typed, and reports a successful send", async () => {
    createInvite.mockResolvedValue({
      ok: true,
      id: "i1",
      code: "abc123",
      url: "https://example.com/invite/abc123",
      role: "viewer",
      expiresAt: "2026-08-12T00:00:00Z",
      emailSent: true,
    });
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="owner" />);

    fireEvent.change(screen.getByPlaceholderText("inviteEmailPlaceholder"), {
      target: { value: "cousin@example.test" },
    });
    fireEvent.click(screen.getByText("createLink"));

    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith("t1", "viewer", "cousin@example.test", true)
    );
    await waitFor(() => expect(document.body.textContent).toContain("shareEmailSentOk"));
  });

  it("surfaces a failed send without hiding the copyable link", async () => {
    createInvite.mockResolvedValue({
      ok: true,
      id: "i1",
      code: "abc123",
      url: "https://example.com/invite/abc123",
      role: "viewer",
      expiresAt: "2026-08-12T00:00:00Z",
      emailSent: false,
    });
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="owner" />);

    fireEvent.change(screen.getByPlaceholderText("inviteEmailPlaceholder"), {
      target: { value: "cousin@example.test" },
    });
    fireEvent.click(screen.getByText("createLink"));

    await waitFor(() => expect(document.body.textContent).toContain("shareEmailFailed"));
    expect(document.body.textContent).toContain("https://example.com/invite/abc123");
  });

  it("shows a re-verify link on an mfa_verify failure", async () => {
    createInvite.mockResolvedValue({
      ok: false,
      error: "mfa_verify",
      message: "Verify your 2FA to continue.",
      redirectTo: "/login/mfa?force=1&next=%2Ft%2Ft1%2Fmembers",
    });
    const { InviteCreateCard } = await import("@/components/members/InviteCreateCard");
    render(<InviteCreateCard treeId="t1" actorRole="owner" />);

    fireEvent.click(screen.getByText("createLink"));

    await waitFor(() => expect(document.body.textContent).toContain("Verify your 2FA"));
    const link = screen.getByText("twoFactorReverify →");
    expect(link.closest("a")?.getAttribute("href")).toBe(
      "/login/mfa?force=1&next=%2Ft%2Ft1%2Fmembers"
    );
  });
});
