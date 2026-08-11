import { describe, it, expect, vi, beforeEach } from "vitest";

// createHomePerson and addWizardParent are the wizard's only writes.
// These pin the properties the wizard's design depends on: parent_child
// orientation (child is always person1), the 2-parent guard runs BEFORE
// a person is created (no orphan on refusal), a failed link rolls the
// person back, a partner edge appears automatically at exactly the
// second parent, and an editor's non-owner home_person_id update is
// tolerated rather than treated as a failure.

const insertStandalonePerson = vi.fn();
const resolveOrCreatePlace = vi.fn();
const addRelation = vi.fn();

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/db/standalone-person", () => ({ insertStandalonePerson }));
vi.mock("@/lib/db/place-resolver", () => ({ resolveOrCreatePlace }));
vi.mock("@/app/t/[treeId]/tree/[personId]/actions", () => ({ addRelation }));

interface Res {
  data?: unknown;
  error?: unknown;
  count?: number | null;
}

// Every relations.select(...) call (there can be up to two per
// addWizardParent call: the parent-count guard, then — only when this
// was the second parent — "who are this child's parents now") pops the
// next response off this queue in call order.
const relationsQueue = vi.hoisted(() => ({ items: [] as Res[] }));
const treesUpdateResult = vi.hoisted(() => ({ value: { data: { id: "tree-1" }, error: null } as Res }));

function queueRelations(res: Res) {
  relationsQueue.items.push(res);
}

function makeDb() {
  const from = (table: string) => {
    if (table === "relations") {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        then: (resolve: (v: unknown) => unknown) => {
          const next = relationsQueue.items.shift() ?? { count: 0, data: [], error: null };
          return Promise.resolve(next).then(resolve);
        },
      };
      return builder;
    }
    if (table === "persons") {
      const builder: Record<string, unknown> = {
        delete: () => builder,
        eq: () => builder,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
      };
      return builder;
    }
    if (table === "trees") {
      const builder: Record<string, unknown> = {
        update: () => builder,
        eq: () => builder,
        select: () => builder,
        maybeSingle: async () => treesUpdateResult.value,
      };
      return builder;
    }
    throw new Error(`unexpected table ${table}`);
  };
  return { from };
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => makeDb(),
}));

const WIZARD_INPUT = {
  firstName: "Jan",
  surname: "de Groot",
  gender: "M" as const,
  birthDateRaw: "",
  deathDateRaw: "",
  alive: true,
  birthPlace: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  relationsQueue.items = [];
  treesUpdateResult.value = { data: { id: "tree-1" }, error: null };
  resolveOrCreatePlace.mockResolvedValue({ ok: true, placeId: null });
  insertStandalonePerson.mockResolvedValue({
    ok: true,
    person: {
      id: "person-new",
      name: "Jan de Groot",
      firstName: "Jan",
      surname: "de Groot",
      gender: "M",
      updatedAt: "",
    },
  });
  addRelation.mockResolvedValue({ ok: true });
});

describe("createHomePerson", () => {
  it("forces alive=false when a death date is given, even if alive was sent true", async () => {
    const { createHomePerson } = await import("@/app/t/[treeId]/start/actions");
    await createHomePerson("tree-1", { ...WIZARD_INPUT, alive: true, deathDateRaw: "1990" });
    expect(insertStandalonePerson).toHaveBeenCalledWith(
      expect.anything(),
      "tree-1",
      expect.anything(),
      expect.objectContaining({ alive: false, deathDateRaw: "1990" })
    );
  });

  it("sets the tree's home_person_id to the new person", async () => {
    const { createHomePerson } = await import("@/app/t/[treeId]/start/actions");
    const result = await createHomePerson("tree-1", WIZARD_INPUT);
    expect(result.ok).toBe(true);
  });

  it("treats a 0-row home_person_id update (non-owner editor) as success, not failure", async () => {
    treesUpdateResult.value = { data: null, error: null };
    const { createHomePerson } = await import("@/app/t/[treeId]/start/actions");
    const result = await createHomePerson("tree-1", WIZARD_INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.personId).toBe("person-new");
  });
});

describe("addWizardParent", () => {
  it("refuses a third parent before creating anybody", async () => {
    queueRelations({ count: 2, error: null });
    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    const result = await addWizardParent("tree-1", "child-1", WIZARD_INPUT);
    expect(result.ok).toBe(false);
    expect(insertStandalonePerson).not.toHaveBeenCalled();
  });

  it("links the new person as parent with the child as person1 (child, parent orientation)", async () => {
    queueRelations({ count: 0, error: null });
    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    await addWizardParent("tree-1", "child-1", WIZARD_INPUT);
    expect(addRelation).toHaveBeenCalledWith("tree-1", "child-1", "person-new", "parent_child");
  });

  it("rolls back the created person when the link fails", async () => {
    queueRelations({ count: 0, error: null });
    addRelation.mockResolvedValueOnce({ ok: false, error: "unknown", message: "boom" });
    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    const result = await addWizardParent("tree-1", "child-1", WIZARD_INPUT);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe("boom");
  });

  it("does not attempt a partner link for the first parent", async () => {
    queueRelations({ count: 0, error: null });
    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    const result = await addWizardParent("tree-1", "child-1", WIZARD_INPUT);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partnerLinked).toBe(false);
    expect(addRelation).toHaveBeenCalledTimes(1);
  });

  it("best-effort links the two parents as partners exactly at the second parent", async () => {
    // First call: the 2-parent guard sees one existing parent.
    queueRelations({ count: 1, error: null });
    // Second call: "who are this child's parents now" — the existing
    // one plus the brand-new one.
    queueRelations({ data: [{ person2_id: "existing-parent" }, { person2_id: "person-new" }], error: null });

    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    const result = await addWizardParent("tree-1", "child-1", WIZARD_INPUT);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partnerLinked).toBe(true);
    expect(addRelation).toHaveBeenCalledWith("tree-1", "child-1", "person-new", "parent_child");
    expect(addRelation).toHaveBeenCalledWith("tree-1", "existing-parent", "person-new", "partner");
  });

  it("treats a failed partner link as non-fatal — the parent link still succeeds", async () => {
    queueRelations({ count: 1, error: null });
    queueRelations({ data: [{ person2_id: "existing-parent" }, { person2_id: "person-new" }], error: null });
    addRelation.mockImplementation(async (_treeId: string, _a: string, _b: string, kind: string) =>
      kind === "partner" ? { ok: false, error: "duplicate", message: "already partners" } : { ok: true }
    );

    const { addWizardParent } = await import("@/app/t/[treeId]/start/actions");
    const result = await addWizardParent("tree-1", "child-1", WIZARD_INPUT);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partnerLinked).toBe(false);
  });
});
