// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// ShareAccessCard is the single Share entry point: pick an access type,
// see that type's own pane. The two things worth protecting are that the
// switch really does swap panes (not just relabel one), and that the
// member pane it always mounts (InviteCreateCard) still gates its send
// button on having an email — a regression here would mean a manager
// could click "send by email" with nothing to send to.

const createInvite = vi.fn();

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
vi.mock("@/app/t/[treeId]/members/actions", () => ({ createInvite }));

afterEach(() => {
  cleanup();
});

describe("ShareAccessCard", () => {
  it("shows the link pane by default and swaps to the member pane on click", async () => {
    const { ShareAccessCard } = await import("@/components/share/ShareAccessCard");
    render(
      <ShareAccessCard
        treeId="t1"
        actorRole="owner"
        linkPane={<div data-testid="link-pane">the link form</div>}
      />
    );

    expect(screen.getByTestId("link-pane")).toBeTruthy();
    expect(screen.queryByText("createInviteLink")).toBeNull();

    fireEvent.click(screen.getByText("shareAccessTypeMember"));

    expect(screen.queryByTestId("link-pane")).toBeNull();
    expect(screen.getByText("createInviteLink")).toBeTruthy();
  });

  it("keeps the member pane's send-by-email checkbox disabled until an email is typed", async () => {
    const { ShareAccessCard } = await import("@/components/share/ShareAccessCard");
    render(
      <ShareAccessCard treeId="t1" actorRole="owner" linkPane={<div>link form</div>} />
    );
    fireEvent.click(screen.getByText("shareAccessTypeMember"));

    const checkbox = screen.getByText("inviteSendByEmailLabel").closest("label")
      ?.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(checkbox.disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText("inviteEmailPlaceholder"), {
      target: { value: "cousin@example.test" },
    });
    expect(checkbox.disabled).toBe(false);
  });
});
