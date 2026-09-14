// @vitest-environment jsdom
//
// Coverage for the person drawer's name-fields sync (lib/names.ts +
// EditForm in components/tree/PersonDrawer.tsx). Three behaviors:
//   1. auto-fill: typing the full name while the parts are empty
//      splits it into firstName/middleName/surname.
//   2. no-clobber: editing a part while the full name and the parts
//      are already out of sync (a legacy row) must NOT touch the full
//      name — this is the regression this work fixes (grandpa's
//      "Dirk Jacobus van der Laan" report: editing one part used to
//      silently delete voornamen that only lived in the full name).
//   3. recompose: editing a part while the full name and parts ARE in
//      sync recomposes the full name from the (now-edited) parts.
//
// Modeled on tests/tree/second-parent-prompt.test.tsx for the mock
// setup and drawerProps/mkPerson helpers.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { buildIndexes } from "@/lib/tree/indexes";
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
    canManagePrivacy: false,
    canEdit: true,
    onFocus: vi.fn(),
    onClose: vi.fn(),
    onPatchPerson: vi.fn(),
    onPatchRelations: vi.fn(),
    onPersonCreated: vi.fn(),
    onBulkHide: vi.fn(),
  };
}

// The four name fields live in <Field label={t(...)}> wrappers, which
// render as a <label> containing a label <span> (whose text is the raw
// i18n key, since the mock returns the key unchanged) followed by the
// input. Locate the input via the field's label text rather than a
// role/placeholder, since none of these inputs have distinguishing
// accessible names of their own.
function fieldInput(labelKey: string): HTMLInputElement {
  const label = screen.getByText(labelKey).closest("label");
  if (!label) throw new Error(`no <label> ancestor for "${labelKey}"`);
  const input = label.querySelector("input");
  if (!input) throw new Error(`no <input> inside the "${labelKey}" field`);
  return input as HTMLInputElement;
}

function enterEditMode() {
  fireEvent.click(screen.getByRole("button", { name: /edit/ }));
}

describe("person drawer name fields stay in sync (or deliberately don't)", () => {
  beforeEach(() => {
    (Element.prototype as any).scrollIntoView = () => {};
    // Timeline/medical/photo sections lazily fetch on mount; they all
    // tolerate a 404 by rendering nothing.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps viewers in read mode and removes the records edit entry point", () => {
    render(<PersonDrawer {...drawerProps(mkPerson({ id: "viewer", name: "Visible relative" }))} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "edit" })).toBeNull();
    expect(screen.queryByRole("link", { name: /drawerScanRecord|drawerFindRecords/ })).toBeNull();
    expect(screen.getAllByText("Visible relative").length).toBeGreaterThan(0);
  });

  it("closes an open edit form when edit permission is revoked", () => {
    const props = drawerProps(mkPerson({ id: "demoted", name: "A relative" }));
    const { rerender } = render(<PersonDrawer {...props} />);
    enterEditMode();
    expect(fieldInput("fullName")).toBeTruthy();
    rerender(<PersonDrawer {...props} canEdit={false} />);
    expect(screen.getByText("fullName").closest("label")).toBeNull();
    expect(screen.queryByRole("button", { name: "edit" })).toBeNull();
    rerender(<PersonDrawer {...props} />);
    expect(screen.getByText("fullName").closest("label")).toBeNull();
    expect(screen.getByRole("button", { name: "edit" })).toBeTruthy();
  });

  it("auto-fills the parts when the full name is typed into an empty row", () => {
    const person = mkPerson({ id: "P1", name: "", firstName: "", middleName: "", surname: "" });
    render(<PersonDrawer {...drawerProps(person)} />);
    enterEditMode();

    const fullNameInput = fieldInput("fullName");
    fireEvent.change(fullNameInput, { target: { value: "Dirk Jacobus van der Laan" } });

    expect(fieldInput("firstName").value).toBe("Dirk Jacobus");
    expect(fieldInput("middleName").value).toBe("van der");
    expect(fieldInput("surname").value).toBe("Laan");
  });

  it("does not clobber the full name when editing a part on an out-of-sync legacy row", () => {
    const person = mkPerson({
      id: "P2",
      name: "Markus Stoffel Jan Luteijn",
      firstName: "Markus",
      middleName: "",
      surname: "Luteijn",
    });
    render(<PersonDrawer {...drawerProps(person)} />);
    enterEditMode();

    fireEvent.change(fieldInput("middleName"), { target: { value: "van" } });

    expect(fieldInput("fullName").value).toBe("Markus Stoffel Jan Luteijn");
    expect(fieldInput("firstName").value).toBe("Markus");
  });

  it("recomposes the full name when editing a part on a row that is in sync", () => {
    const person = mkPerson({
      id: "P3",
      name: "Twan Ferdinand Nieuwets",
      firstName: "Twan Ferdinand",
      middleName: "",
      surname: "Nieuwets",
    });
    render(<PersonDrawer {...drawerProps(person)} />);
    enterEditMode();

    fireEvent.change(fieldInput("surname"), { target: { value: "Nieuwets-Jansen" } });

    expect(fieldInput("fullName").value).toBe("Twan Ferdinand Nieuwets-Jansen");
  });
});
