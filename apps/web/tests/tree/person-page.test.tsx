// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { buildIndexes } from "@/lib/tree/indexes";
import { PersonPage } from "@/components/tree/PersonPage";
import { PersonDrawer } from "@/components/tree/PersonDrawer";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
  useLocale: () => ({ locale: "en", setLocale: () => {} }),
}));
vi.mock("@/app/t/[treeId]/tree/[personId]/actions", () => ({
  addRelation: vi.fn(),
  removeRelation: vi.fn(),
  updateRelationDetails: vi.fn(),
  createPersonAndLink: vi.fn(),
  bulkHidePersons: vi.fn(),
  createLifeEvent: vi.fn(),
  deleteLifeEvent: vi.fn(),
  updateLifeEvent: vi.fn(),
  deletePerson: vi.fn(),
  deletePersonAvatar: vi.fn(),
  uploadPersonAvatar: vi.fn(),
}));

const TREE_ID = "t1";

function mkPerson(overrides: Partial<TreePerson> & { id: string }): TreePerson {
  return {
    name: "",
    gender: "X",
    nickname: "",
    firstName: "",
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    // Non-null so the drawer skips its lazy details fetch and Edit is
    // enabled.
    notes: "",
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as TreePerson;
}

function buildPayload(person: TreePerson): TreePayload {
  return { persons: [person], relations: [] };
}

function drawerProps(person: TreePerson) {
  const payload = buildPayload(person);
  const indexes = buildIndexes(payload);
  return {
    treeId: TREE_ID,
    person,
    relations: { parents: [], partners: [], children: [] },
    allPersons: payload.persons,
    indexes,
    canManagePrivacy: false, canEdit: true,
    onFocus: vi.fn(),
    onClose: vi.fn(),
    onPatchPerson: vi.fn(),
    onPatchRelations: vi.fn(),
    onPersonCreated: vi.fn(),
    onBulkHide: vi.fn(),
  };
}


beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("links the drawer to this person's full page, but not on public shares", () => {
  const props = drawerProps(mkPerson({ id: "p1", name: "Jane" }));
  const { rerender } = render(<PersonDrawer {...props} />);
  expect(screen.getByRole("link", { name: "personOpenFullPage" }).getAttribute("href")).toBe("/t/t1/persons/p1");
  rerender(<PersonDrawer {...props} restricted />);
  expect(screen.queryByRole("link", { name: "personOpenFullPage" })).toBeNull();
});

it("renders the complete notes and a page heading, without drawer dismissal", () => {
  const person = mkPerson({ id: "p1", name: "Jane", notes: "A long family history. ".repeat(200) });
  render(<PersonPage treeId="t1" personId="p1" initialPayload={buildPayload(person)} canManagePrivacy={false} canEdit={false} />);
  expect(screen.getByRole("heading", { level: 1, name: "Jane" })).toBeTruthy();
  expect(screen.getByText(/A long family history/).textContent).toBe(person.notes);
  expect(screen.getByRole("button", { name: /personBackToTree/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  expect(screen.queryByRole("button", { name: "edit" })).toBeNull();
});

it("warns before expanding a person with unsaved edits", () => {
  render(<PersonDrawer {...drawerProps(mkPerson({ id: "p1", name: "Jane" }))} />);
  fireEvent.click(screen.getByRole("button", { name: "edit" }));
  fireEvent.change(screen.getByText("fullName").closest("label")!.querySelector("input")!, { target: { value: "Jane Changed" } });
  fireEvent.click(screen.getByRole("link", { name: "personOpenFullPage" }));
  expect(screen.getByRole("alert").textContent).toContain("unsavedLeaveTitle");
  fireEvent.click(screen.getByRole("button", { name: "keepEditing" }));
  expect(screen.queryByRole("alert")).toBeNull();
});
