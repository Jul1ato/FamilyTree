// @vitest-environment jsdom
//
// Regression tests for the disappearing second-parent question
// (grandpa Tjeerd's report, 2026-08-19): after adding a child to a
// married parent, the "Is X also a parent of Y?" modal sometimes
// vanished before he could click YES — the question lived only in
// RelationsSection state, so anything that remounted the drawer
// mid-question ate it, and an unanswered question silently became
// "this child has one parent" (plus the overlapping connector lines
// that come with a half-linked child).
//
// The fix parks the asked-but-unanswered question in sessionStorage
// (`ft-second-parent:<treeId>`) and revives it on mount, re-validating
// the candidates against the current payload. These tests cover:
//   1. a parked question is re-asked on mount, and YES writes the link
//   2. a parked question that was answered elsewhere is cleared, not asked
//   3. asking the question (link-existing-child flow) parks it, and the
//      question survives a full drawer unmount/remount
//   4. Escape cannot close the drawer out from under the question
//
// NOTE (harness): KeyboardEvents here must be dispatched on an element
// (document.body / the focused button), never on window directly — at
// window-target dispatch the capture-phase shield has no phase
// advantage, which is not how real key events behave.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import { buildIndexes } from "@/lib/tree/indexes";
import { PersonDrawer } from "@/components/tree/PersonDrawer";

const addRelation = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true as const }))
);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string) => key,
  useLocale: () => ({ locale: "en", setLocale: () => {} }),
}));
vi.mock("@/app/t/[treeId]/tree/[personId]/actions", () => ({
  addRelation,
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
const STORAGE_KEY = `ft-second-parent:${TREE_ID}`;

function mkPerson(id: string): TreePerson {
  return {
    id,
    name: id,
    gender: "X",
    nickname: "",
    firstName: id,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    // Non-null so the drawer skips its lazy details fetch.
    notes: "",
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
  } as TreePerson;
}

const rel = (p1: string, p2: string, kind: number) =>
  [p1, p2, kind, null, null, null, null, null] as TreePayload["relations"][number];

function buildPayload(kidLinkedToMom: boolean, kidLinkedToDad = true): TreePayload {
  const relations = [rel("DAD", "MOM", 1)];
  if (kidLinkedToDad) relations.push(rel("KID", "DAD", 3));
  if (kidLinkedToMom) relations.push(rel("KID", "MOM", 3));
  return { persons: [mkPerson("DAD"), mkPerson("MOM"), mkPerson("KID")], relations };
}

function drawerProps(payload: TreePayload, focus = "DAD") {
  const indexes = buildIndexes(payload);
  const byId = (id: string) => indexes.personById.get(id)!;
  const map = (ids: string[] | undefined) => (ids ?? []).map(byId);
  return {
    treeId: TREE_ID,
    person: byId(focus),
    relations: {
      parents: map(indexes.parentsOf.get(focus)),
      partners: map(indexes.partnersOf.get(focus)),
      children: map(indexes.childrenOf.get(focus)),
    },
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

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("second-parent question survives losing its component state", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    addRelation.mockClear();
    addRelation.mockResolvedValue({ ok: true as const });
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

  it("re-asks a parked question on mount, and YES links the second parent", async () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ parentId: "DAD", childId: "KID" })
    );
    const props = drawerProps(buildPayload(false));
    render(<PersonDrawer {...props} />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("secondParentQuestion");

    fireEvent.click(screen.getByRole("button", { name: "yes" }));
    await flush();

    expect(addRelation).toHaveBeenCalledWith(TREE_ID, "KID", "MOM", "parent_child", undefined);
    expect(props.onPatchRelations).toHaveBeenCalledWith(
      [["KID", "MOM", 3, null, null, null, null, null]],
      []
    );
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears a parked question that was already answered elsewhere", async () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ parentId: "DAD", childId: "KID" })
    );
    // KID is already linked to both DAD and MOM.
    render(<PersonDrawer {...drawerProps(buildPayload(true))} />);
    await flush();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(addRelation).not.toHaveBeenCalled();
  });

  it("parks the question when a child is added, and it survives a remount", async () => {
    // KID exists but is nobody's child yet.
    const before = buildPayload(false, false);
    const propsBefore = drawerProps(before);
    const { unmount } = render(<PersonDrawer {...propsBefore} />);

    // Enter edit mode and link KID as DAD's child via the picker.
    fireEvent.click(screen.getByRole("button", { name: /edit/ }));
    const picker = screen.getByPlaceholderText("addChild");
    fireEvent.change(picker, { target: { value: "KID" } });
    fireEvent.mouseDown(await screen.findByRole("button", { name: /KID/ }));
    await flush();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY)!)).toEqual({
      parentId: "DAD",
      childId: "KID",
    });

    // The bug: anything remounting the drawer here used to eat the
    // question. Simulate the wipe, remount on the updated payload —
    // the question must come straight back.
    unmount();
    render(<PersonDrawer {...drawerProps(buildPayload(false))} />);

    const revived = await screen.findByRole("dialog");
    expect(revived.textContent).toContain("secondParentQuestion");
  });

  it("Escape does not close the drawer while the question is open", async () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ parentId: "DAD", childId: "KID" })
    );
    const props = drawerProps(buildPayload(false));
    render(<PersonDrawer {...props} />);
    await screen.findByRole("dialog");

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeTruthy();

    // Once answered, Escape closes the drawer as before.
    fireEvent.click(screen.getByRole("button", { name: "no" }));
    await flush();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalled();
  });
});
