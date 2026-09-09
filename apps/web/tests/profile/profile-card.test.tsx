// @vitest-environment jsdom
//
// ProfileCard is an async server component, so it's rendered with
// `render(await ProfileCard(props))` rather than JSX — calling an async
// component function directly returns a Promise of the element tree.
//
// The one piece of business logic worth pinning here: the "this is me"
// line reads the linked person through the VIEWER's own RLS-scoped
// query, so a hidden or vanished person must make the line disappear
// for every viewer, not just non-privileged ones — this card must never
// become a second place that has to re-decide who's allowed to see a
// hidden person.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { MemberProfile } from "@/lib/members/profiles";

vi.mock("@/lib/i18n/context", () => ({
  useLocale: () => ({ locale: "en" }),
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

afterEach(() => cleanup());

// Real template for the one key ProfileCard itself splices React nodes
// into (fillTokens needs the actual {member}/{person} tokens); every
// other key just echoes itself, same as the rest of this suite.
function t(key: string, vars?: Record<string, unknown>): string {
  if (key === "profileIsPerson") return "{member} is {person} in this tree";
  return vars ? `${key}:${JSON.stringify(vars)}` : key;
}

const TREE = "11111111-1111-1111-1111-111111111111";

function baseProfile(overrides: Partial<MemberProfile> = {}): MemberProfile {
  return {
    userId: "user-1",
    displayName: "Julian",
    avatarUrl: null,
    bio: null,
    location: null,
    personId: null,
    role: "editor",
    addedAt: "2026-08-01T00:00:00Z",
    ...overrides,
  };
}

function dbReturning(person: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: person }),
          }),
        }),
      }),
    }),
  } as never;
}

describe("ProfileCard", () => {
  it("renders bio and location when present", async () => {
    const { ProfileCard } = await import(
      "@/app/t/[treeId]/members/[userId]/ProfileCard"
    );
    const profile = baseProfile({ bio: "Loves archives.", location: "Rotterdam" });
    render(
      await ProfileCard({
        db: dbReturning(null),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: false,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.getByText("Loves archives.")).toBeTruthy();
    expect(screen.getByText("Rotterdam")).toBeTruthy();
  });

  it("shows the linked person when one is set and visible", async () => {
    const { ProfileCard } = await import(
      "@/app/t/[treeId]/members/[userId]/ProfileCard"
    );
    const profile = baseProfile({ personId: "person-1" });
    render(
      await ProfileCard({
        db: dbReturning({ id: "person-1", name: "Jan de Groot", avatar_path: null, hidden: false }),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: false,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.getByText("Jan de Groot")).toBeTruthy();
  });

  it("suppresses the this-is-me line when the linked person is hidden", async () => {
    const { ProfileCard } = await import(
      "@/app/t/[treeId]/members/[userId]/ProfileCard"
    );
    const profile = baseProfile({ personId: "person-1" });
    render(
      await ProfileCard({
        db: dbReturning({ id: "person-1", name: "Jan de Groot", avatar_path: null, hidden: true }),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: false,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.queryByText("Jan de Groot")).toBeNull();
  });

  it("suppresses the this-is-me line when the linked person no longer resolves", async () => {
    const { ProfileCard } = await import(
      "@/app/t/[treeId]/members/[userId]/ProfileCard"
    );
    // personId set but the row is gone (or filtered out by RLS) — the
    // query returns no row.
    const profile = baseProfile({ personId: "person-1" });
    render(
      await ProfileCard({
        db: dbReturning(null),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: false,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.queryByText(/is .* in this tree/)).toBeNull();
  });

  it("shows the edit-profile button and link picker only on your own card", async () => {
    const { ProfileCard } = await import(
      "@/app/t/[treeId]/members/[userId]/ProfileCard"
    );
    const profile = baseProfile();

    const { unmount } = render(
      await ProfileCard({
        db: dbReturning(null),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: false,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.queryByText("profileEditButton")).toBeNull();
    unmount();

    render(
      await ProfileCard({
        db: dbReturning(null),
        treeId: TREE,
        profile,
        name: "Julian",
        isSelf: true,
        joined: "1 August 2026",
        t,
      })
    );
    expect(screen.getByText("profileEditButton")).toBeTruthy();
    expect(screen.getByText("profileLinkPersonButton")).toBeTruthy();
  });
});
