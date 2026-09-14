// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/context";
import { TreeNav } from "@/components/nav/TreeNav";
let pathname = "/t/tree/records";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/link", () => ({ default: ({ prefetch: _prefetch, ...props }: React.ComponentProps<"a"> & { prefetch?: boolean }) => <a {...props} /> }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button>Account</button> }));
vi.mock("@/components/collaboration/Inbox", () => ({ useInbox: () => ({ enabled: true, data: { unread: 3 } }) }));
vi.mock("@/components/collaboration/Provider", () => ({ useCollaborationLabels: () => ({ inbox: "Inbox", unread: "unread" }) }));
const props = { treeId: "tree", email: "test@example.test", userId: "user", accountName: null, accountAvatarUrl: null, canAdmin: true, canViewRecords: true, trashCount: 2 };
beforeEach(() => { pathname = "/t/tree/records"; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function mount(overrides: Partial<typeof props> = {}) {
  return render(<LocaleProvider initialLocale="en"><TreeNav {...props} {...overrides} /></LocaleProvider>);
}
function openMenu() { fireEvent.click(screen.getByRole("button", { name: /More/ })); return screen.getByRole("menu"); }
it("keeps the source library beside photos and opens photos without a dropdown", () => {
  mount();
  expect(screen.getAllByRole("link").map(link => link.textContent)).toEqual(["Tree", "Photos", "Sources", "Research"]);
  expect(screen.getByRole("link", { name: "Photos" }).getAttribute("href")).toBe("/t/tree/photos");
  expect(screen.getByRole("link", { name: "Research" }).getAttribute("aria-current")).toBe("page");
  expect(screen.queryByRole("button", { name: "Photos" })).toBeNull();
});
it("groups secondary destinations, marks the current page, and closes after selecting a link", () => {
  pathname = "/t/tree/members/user";
  mount();
  const menu = openMenu();
  expect(within(menu).getAllByRole("group").map(group => group.getAttribute("aria-label"))).toEqual(["Explore", "Family", "Tree tools", "Settings"]);
  const members = within(menu).getByRole("menuitem", { name: "Members & invites" });
  expect(members.getAttribute("aria-current")).toBe("page");
  expect(within(menu).getByRole("menuitem", { name: "Inbox, 3 unread" })).toBeTruthy();
  fireEvent.click(members);
  expect(screen.queryByRole("menu")).toBeNull();
});
it("retains all primary links in the mobile menu and respects permissions", () => {
  mount({ canAdmin: false, canViewRecords: false });
  const menu = openMenu();
  expect(within(menu).getByRole("menuitem", { name: "Tree" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Photos" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Sources" })).toBeTruthy();
  expect(within(menu).getByRole("menuitem", { name: "Insights" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Research" })).toBeNull();
  expect(within(menu).queryByRole("menuitem", { name: "Research" })).toBeNull();
  expect(within(menu).queryByRole("group", { name: "Settings" })).toBeNull();
});
it("closes on Escape and restores focus to the menu trigger", () => {
  mount();
  const trigger = screen.getByRole("button", { name: /More/ });
  openMenu();
  screen.getByRole("menuitem", { name: "Insights" }).focus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("marks Sources active on source detail pages",()=>{pathname="/t/tree/sources/source-id";mount();expect(screen.getByRole("link",{name:"Sources"}).getAttribute("aria-current")).toBe("page");});
