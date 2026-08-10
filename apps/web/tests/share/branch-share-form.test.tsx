// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";

// BranchShareForm is the one form behind both the viewer's Share dialog
// and the members page's create card. Its job is to keep the number it
// shows before minting a link in exact agreement with what the /share
// page will actually render — same computeRelatedSet call, same
// PRINT_MAX_CARDS ceiling, hidden persons excluded on both sides.

const createBranchShare = vi.fn();

vi.mock("@/lib/i18n/context", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));
vi.mock("@/app/t/[treeId]/members/actions", () => ({ createBranchShare }));

function person(id: string, name: string, extra: Partial<TreePerson> = {}): TreePerson {
  return {
    id,
    name,
    gender: "X",
    nickname: "",
    firstName: name,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function indexesFrom(persons: TreePerson[], parentChild: Array<[string, string]>): TreeIndexes {
  const personById = new Map(persons.map((p) => [p.id, p]));
  const childrenOf = new Map<string, string[]>();
  const parentsOf = new Map<string, string[]>();
  for (const [parentId, childId] of parentChild) {
    const kids = childrenOf.get(parentId) ?? [];
    kids.push(childId);
    childrenOf.set(parentId, kids);
    const pars = parentsOf.get(childId) ?? [];
    pars.push(parentId);
    parentsOf.set(childId, pars);
  }
  return { personById, childrenOf, parentsOf, partnersOf: new Map(), partnerMarriage: new Map() };
}

// root -> child1, child2 ; child1 -> grandchild1
function smallFamily() {
  const persons = [
    person("root", "Root Person"),
    person("child1", "Child One"),
    person("child2", "Child Two"),
    person("grandchild1", "Grandchild One"),
  ];
  const indexes = indexesFrom(persons, [
    ["root", "child1"],
    ["root", "child2"],
    ["child1", "grandchild1"],
  ]);
  return { persons, indexes };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
});

describe("BranchShareForm defaults + preview", () => {
  it("pre-fills the root and depth from props and shows a matching preview", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    expect(screen.getByText("Root Person")).toBeTruthy();
    // depth 1: root + 2 direct children, generations = 2 (root, children)
    expect(document.body.textContent).toContain(
      'printSummary:{"persons":3,"generations":2}'
    );
  });

  it("reaches the grandchild once depth covers it", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={2}
      />
    );

    // depth 2: root + 2 children + 1 grandchild, generations = 3
    expect(document.body.textContent).toContain(
      'printSummary:{"persons":4,"generations":3}'
    );
  });

  it("excludes hidden persons from the preview count", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const persons = [
      person("root", "Root Person"),
      person("child1", "Child One"),
      person("hiddenChild", "Hidden Child", { hidden: true }),
    ];
    const indexes = indexesFrom(persons, [
      ["root", "child1"],
      ["root", "hiddenChild"],
    ]);
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    // root + child1 only — hiddenChild is in the branch set but not counted.
    expect(document.body.textContent).toContain(
      'printSummary:{"persons":2,"generations":2}'
    );
  });
});

describe("BranchShareForm print-limit note", () => {
  it("keeps Create enabled and shows a non-blocking note once the branch exceeds PRINT_MAX_CARDS", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const persons = [person("root", "Root Person")];
    const parentChild: Array<[string, string]> = [];
    for (let i = 0; i < 700; i++) {
      const id = `child${i}`;
      persons.push(person(id, `Child ${i}`));
      parentChild.push(["root", id]);
    }
    const indexes = indexesFrom(persons, parentChild);
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    expect(document.body.textContent).toContain("shareBranchPrintLimitNote");
    const button = screen.getByText("shareBranchCreate").closest("button");
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("BranchShareForm scope switch", () => {
  // parent -> root -> child1, child2 ; child1 -> grandchild1. "branch"
  // (root's descendants) and "extended" (root's whole blood component)
  // disagree about whether "parent" belongs, which is exactly the case
  // the scope picker exists to let someone choose.
  function familyWithAncestor() {
    const persons = [
      person("parent", "Parent Person"),
      person("root", "Root Person"),
      person("child1", "Child One"),
      person("child2", "Child Two"),
      person("grandchild1", "Grandchild One"),
    ];
    const indexes = indexesFrom(persons, [
      ["parent", "root"],
      ["root", "child1"],
      ["root", "child2"],
      ["child1", "grandchild1"],
    ]);
    return { persons, indexes };
  }

  it("recomputes the preview when the scope changes from branch to extended", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = familyWithAncestor();
    render(
      <BranchShareForm treeId="t1" persons={persons} indexes={indexes} initialRootId="root" />
    );

    // branch (default): root's descendants only — parent excluded.
    expect(document.body.textContent).toContain(
      'printSummary:{"persons":4,"generations":3}'
    );

    fireEvent.click(screen.getByRole("button", { name: "toolbarViewLabel" }));
    fireEvent.mouseDown(screen.getByText("toolbarViewExtended"));

    // extended: the whole blood component — parent now included.
    await waitFor(() =>
      expect(document.body.textContent).toContain(
        'printSummary:{"persons":5,"generations":4}'
      )
    );
  });
});

describe("BranchShareForm create flow", () => {
  it("shows the URL on success", async () => {
    createBranchShare.mockResolvedValue({
      ok: true,
      share: {
        id: "s1",
        code: "abc",
        url: "https://example.com/share/abc",
        rootPersonId: "root",
        rootName: "Root Person",
        mode: "branch",
        gensUp: 6,
        gensDown: 1,
        showNotes: false,
        showPhotos: true,
        hideLiving: true,
        yearOnlyDates: false,
        hasPassword: false,
        expiresAt: null,
        createdAt: "2026-01-01T00:00:00Z",
      },
    });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    fireEvent.click(screen.getByText("shareBranchCreate"));
    await waitFor(() =>
      expect(screen.getByDisplayValue("https://example.com/share/abc")).toBeTruthy()
    );
    expect(createBranchShare).toHaveBeenCalledWith("t1", {
      rootPersonId: "root",
      mode: "branch",
      gensUp: 6,
      gensDown: 1,
      showNotes: false,
      showPhotos: true,
      hideLiving: true,
      yearOnlyDates: false,
      password: undefined,
      expiresIn: null,
    });
  });

  it("renders a re-verify link when the server demands a 2FA step-up", async () => {
    createBranchShare.mockResolvedValue({
      ok: false,
      error: "mfa_verify",
      message: "Verify your 2FA to continue.",
      redirectTo: "/login/mfa?force=1&next=%2Ft%2Ft1%2Fmembers",
    });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    fireEvent.click(screen.getByText("shareBranchCreate"));
    await waitFor(() => expect(document.body.textContent).toContain("Verify your 2FA"));
    const link = screen.getByText("twoFactorReverify →");
    expect(link.closest("a")?.getAttribute("href")).toBe(
      "/login/mfa?force=1&next=%2Ft%2Ft1%2Fmembers"
    );
  });
});

describe("BranchShareForm privacy/protection defaults", () => {
  it("defaults hideLiving on and yearOnlyDates off, with expiry set to Never", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    expect(
      screen.getByRole("switch", { name: "shareHideLivingLabel" }).getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen.getByRole("switch", { name: "shareYearOnlyLabel" }).getAttribute("aria-checked")
    ).toBe("false");
    expect(screen.getByRole("button", { name: "shareExpiryLabel" }).textContent).toContain(
      "shareExpiryNever"
    );
  });

  it("blocks Create and shows a hint for a password shorter than 4 characters", async () => {
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: "abc" } });

    expect(document.body.textContent).toContain("sharePasswordTooShort");
    const button = screen.getByText("shareBranchCreate").closest("button");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("BranchShareForm success card", () => {
  function mintedShare(overrides: Record<string, unknown> = {}) {
    return {
      id: "s1",
      code: "abc",
      url: "https://example.com/share/abc",
      rootPersonId: "root",
      rootName: "Root Person",
      mode: "branch",
      gensUp: 6,
      gensDown: 1,
      showNotes: false,
      showPhotos: true,
      hideLiving: true,
      yearOnlyDates: false,
      hasPassword: false,
      expiresAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      ...overrides,
    };
  }

  it("replaces the form with a success card, not a mixed view", async () => {
    createBranchShare.mockResolvedValue({ ok: true, share: mintedShare() });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    fireEvent.click(screen.getByText("shareBranchCreate"));
    await waitFor(() => expect(screen.getByText("shareCreatedTitle")).toBeTruthy());

    // The scope picker and its "Create" button are gone — only the
    // success card and its own controls remain.
    expect(screen.queryByRole("button", { name: "toolbarViewLabel" })).toBeNull();
    expect(screen.queryByText("shareBranchCreate")).toBeNull();
  });

  it("shows the not-emailed password note only when a password was set", async () => {
    createBranchShare.mockResolvedValue({ ok: true, share: mintedShare({ hasPassword: true }) });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: "hunter2" } });
    fireEvent.click(screen.getByText("shareBranchCreate"));

    await waitFor(() => expect(screen.getByText("shareCreatedTitle")).toBeTruthy());
    expect(document.body.textContent).toContain("sharePasswordNotEmailed");
  });

  it("omits the not-emailed note when no password was set", async () => {
    createBranchShare.mockResolvedValue({ ok: true, share: mintedShare({ hasPassword: false }) });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    fireEvent.click(screen.getByText("shareBranchCreate"));
    await waitFor(() => expect(screen.getByText("shareCreatedTitle")).toBeTruthy());
    expect(document.body.textContent).not.toContain("sharePasswordNotEmailed");
  });

  it("'Create another link' returns to the form, keeping scope but clearing url/password", async () => {
    createBranchShare.mockResolvedValue({ ok: true, share: mintedShare({ hasPassword: true }) });
    const { BranchShareForm } = await import("@/components/share/BranchShareForm");
    const { persons, indexes } = smallFamily();
    render(
      <BranchShareForm
        treeId="t1"
        persons={persons}
        indexes={indexes}
        initialRootId="root"
        initialGensDown={1}
      />
    );

    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: "hunter2" } });
    fireEvent.click(screen.getByText("shareBranchCreate"));
    await waitFor(() => expect(screen.getByText("shareCreatedTitle")).toBeTruthy());

    fireEvent.click(screen.getByText("shareCreateAnother"));

    // Back to the form: the scope picker is visible again, and the root
    // person (a scope selection) is still pre-filled.
    expect(screen.getByRole("button", { name: "toolbarViewLabel" })).toBeTruthy();
    expect(screen.getByText("Root Person")).toBeTruthy();
    // The password field is cleared, not carried over into the next link.
    const clearedPasswordInput = document.querySelector(
      'input[type="password"]'
    ) as HTMLInputElement;
    expect(clearedPasswordInput.value).toBe("");
  });
});
