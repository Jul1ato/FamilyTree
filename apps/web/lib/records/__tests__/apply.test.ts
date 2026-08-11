import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposedPersonFields } from "@/lib/ai/proposals";
import type { PersonEdits } from "@/app/t/[treeId]/tree/[personId]/actions";
import type {
  MatchCandidate,
  PersonSnapshot,
  ReviewPersonItem,
  ReviewPlan,
} from "../plan";

// The applier is the only thing in this feature that writes. What is
// tested here is the shape of what it asks for — creation order, which
// relations it does NOT duplicate, what it refuses to overwrite, and that
// one item failing does not take the rest of the certificate with it.
//
// Every server action is mocked. That is the point: the real ones are
// covered by their own RLS and the drawer's tests, and re-testing them
// here would only prove that the mocks were written twice.

const addRelation = vi.fn();
const createLifeEvent = vi.fn();
const createPersonAndLink = vi.fn();
const updateRelationDetails = vi.fn();
const createStandalonePerson = vi.fn();
const createSourceWithCitations = vi.fn();

vi.mock("@/app/t/[treeId]/tree/[personId]/actions", () => ({
  addRelation: (...args: unknown[]) => addRelation(...args),
  createLifeEvent: (...args: unknown[]) => createLifeEvent(...args),
  createPersonAndLink: (...args: unknown[]) => createPersonAndLink(...args),
  updateRelationDetails: (...args: unknown[]) => updateRelationDetails(...args),
}));

vi.mock("@/app/t/[treeId]/records/actions", () => ({
  createStandalonePerson: (...args: unknown[]) => createStandalonePerson(...args),
  createSourceWithCitations: (...args: unknown[]) => createSourceWithCitations(...args),
}));

const { applyReviewPlan, defaultSelections, mergeForApply } = await import("../apply");

const TREE = "tree-1";

function snapshot(over: Partial<PersonSnapshot> = {}): PersonSnapshot {
  return {
    name: "Willem de Groot",
    firstName: "Willem",
    middleName: "",
    surname: "de Groot",
    nickname: "",
    gender: "M",
    birthPlace: "",
    deathPlace: "",
    alive: null,
    isPlaceholder: false,
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function candidate(personId: string, over: Partial<MatchCandidate> = {}): MatchCandidate {
  return {
    personId,
    name: "Willem de Groot",
    birth: "1897",
    death: null,
    birthPlace: null,
    score: 95,
    reasons: [],
    conflicts: [],
    snapshot: snapshot(),
    ...over,
  };
}

function item(
  ref: string,
  over: Partial<ReviewPersonItem> = {}
): ReviewPersonItem {
  return {
    ref,
    role: "child",
    displayName: `Person ${ref}`,
    gender: "M",
    confidence: "high",
    notes: "",
    fieldUpdates: {},
    candidates: [],
    suggestion: { kind: "create" },
    unambiguous: true,
    ...over,
  };
}

function plan(over: Partial<ReviewPlan> = {}): ReviewPlan {
  return {
    provenance: { kind: "scan", scanId: "scan-1" },
    record: {
      recordType: "baptism",
      recordDateRaw: "12-03-1897",
      placeText: "Aalten",
      archiveOrSource: "",
      registrationNumber: "",
      transcript: "",
      confidenceNote: "",
      persons: [],
      relationships: [],
    },
    persons: [],
    relations: [],
    events: [],
    source: { title: "Doopinschrijving", citation: "…", url: "" },
    archiveScan: null,
    ...over,
  };
}

/** Mirrors the two endpoints the applier talks to directly. */
function mockFetch(over?: { updateOk?: boolean; detailsOk?: boolean }) {
  const calls: Array<{ url: string; body?: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (url.endsWith("/update")) {
        return {
          ok: true,
          json: async () =>
            over?.updateOk === false
              ? { ok: false, error: "conflict", message: "Someone else saved changes." }
              : { ok: true, updatedAt: "2026-02-02T00:00:00Z" },
        } as unknown as Response;
      }
      return {
        ok: over?.detailsOk !== false,
        json: async () => ({ notes: "", birthDateRaw: "", deathDateRaw: "" }),
      } as unknown as Response;
    })
  );
  return calls;
}

beforeEach(() => {
  vi.clearAllMocks();
  createPersonAndLink.mockResolvedValue({
    ok: true,
    newPersonId: "new-1",
    person: {
      id: "new-1",
      name: "Person p1",
      firstName: "Person",
      surname: "p1",
      gender: "M",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  });
  createStandalonePerson.mockResolvedValue({
    ok: true,
    person: {
      id: "solo-1",
      name: "Person p3",
      firstName: "Person",
      surname: "p3",
      gender: "M",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  });
  addRelation.mockResolvedValue({ ok: true });
  createLifeEvent.mockResolvedValue({ ok: true });
  updateRelationDetails.mockResolvedValue({ ok: true });
  createSourceWithCitations.mockResolvedValue({ ok: true, sourceId: "src-1", citedPersons: 1 });
  mockFetch();
});

describe("mergeForApply", () => {
  const current: PersonEdits = {
    name: "Willem de Groot",
    firstName: "Willem",
    middleName: "",
    surname: "de Groot",
    nickname: "",
    gender: "M",
    birthDateRaw: "1897",
    deathDateRaw: "",
    birthPlace: "",
    deathPlace: "",
    alive: null,
    notes: "",
    isPlaceholder: false,
  };

  it("fills a blank field", () => {
    const fields: ProposedPersonFields = { birthPlace: "Aalten" };
    const { edits, changed } = mergeForApply(current, fields, new Set());
    expect(changed).toBe(true);
    expect(edits.birthPlace).toBe("Aalten");
  });

  it("leaves an existing value alone unless it was ticked", () => {
    const fields: ProposedPersonFields = { birthDateRaw: "12-03-1897" };
    const untouched = mergeForApply(current, fields, new Set());
    expect(untouched.changed).toBe(false);
    expect(untouched.edits.birthDateRaw).toBe("1897");

    const ticked = mergeForApply(current, fields, new Set(["birthDateRaw"]));
    expect(ticked.changed).toBe(true);
    expect(ticked.edits.birthDateRaw).toBe("12-03-1897");
  });

  it("treats an unrecorded gender as blank but a recorded one as a value", () => {
    const toUnknown = mergeForApply({ ...current, gender: "X" }, { gender: "V" }, new Set());
    expect(toUnknown.edits.gender).toBe("V");

    const overRecorded = mergeForApply(current, { gender: "V" }, new Set());
    expect(overRecorded.changed).toBe(false);
    expect(overRecorded.edits.gender).toBe("M");
  });

  it("marks somebody deceased when the record gives a death date", () => {
    const { edits, changed } = mergeForApply(
      current,
      { deathDateRaw: "1950", alive: false },
      new Set()
    );
    expect(changed).toBe(true);
    expect(edits.alive).toBe(false);
    expect(edits.deathDateRaw).toBe("1950");
  });
});

describe("defaultSelections", () => {
  it("keeps everything the matcher suggested in review mode", () => {
    const p = plan({
      persons: [item("p1"), item("p2", { unambiguous: false })],
      relations: [
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "", marriageDateRaw: "", marriagePlace: "" },
      ],
      events: [
        { personRef: "p2", eventKind: "baptism", eventDateRaw: "", placeText: "", profession: "", residence: "", info: "" },
      ],
    });
    const selections = defaultSelections(p, "review");
    expect(selections.persons.p1.decision.kind).toBe("create");
    expect(selections.persons.p2.decision.kind).toBe("create");
    expect(selections.relations).toEqual([0]);
    expect(selections.events).toEqual([0]);
  });

  it("drops the doubtful half — and anything naming it — in auto mode", () => {
    const p = plan({
      persons: [item("p1"), item("p2", { unambiguous: false })],
      relations: [
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "", marriageDateRaw: "", marriagePlace: "" },
      ],
      events: [
        { personRef: "p2", eventKind: "baptism", eventDateRaw: "", placeText: "", profession: "", residence: "", info: "" },
      ],
    });
    const selections = defaultSelections(p, "auto");
    expect(selections.persons.p1.decision.kind).toBe("create");
    expect(selections.persons.p2.decision.kind).toBe("skip");
    // The edge and the event both name p2, who nobody confirmed.
    expect(selections.relations).toEqual([]);
    expect(selections.events).toEqual([]);
  });

  it("never ticks an overwrite by default, in any mode", () => {
    const p = plan({
      persons: [
        item("p1", {
          suggestion: { kind: "match", personId: "x" },
          candidates: [
            candidate("x", {
              conflicts: [{ field: "birthPlace", current: "Aalten", proposed: "Winterswijk" }],
            }),
          ],
        }),
      ],
    });
    for (const mode of ["confirm_each", "review", "auto"] as const) {
      expect(defaultSelections(p, mode).persons.p1.overwrite).toEqual([]);
    }
  });
});

describe("applyReviewPlan", () => {
  it("creates a person attached to the one already resolved, not standalone", async () => {
    const p = plan({
      persons: [
        item("p1", {
          suggestion: { kind: "match", personId: "existing-1" },
          candidates: [candidate("existing-1")],
        }),
        item("p2", { suggestion: { kind: "create" }, displayName: "Hendrik de Groot" }),
      ],
      relations: [
        // p2 is the PARENT of p1.
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "", marriageDateRaw: "", marriagePlace: "" },
      ],
    });
    const summary = await applyReviewPlan(TREE, p, defaultSelections(p, "review"));

    expect(createStandalonePerson).not.toHaveBeenCalled();
    expect(createPersonAndLink).toHaveBeenCalledWith(
      TREE,
      "existing-1",
      "parent",
      { name: "Hendrik de Groot", gender: "M" }
    );
    // The edge was written by the creation, so it is not written again.
    expect(addRelation).not.toHaveBeenCalled();
    expect(summary.failed).toBe(0);
  });

  it("falls back to a standalone person when nothing anchors them", async () => {
    const p = plan({
      persons: [item("p3", { displayName: "Anna Wilterdink", role: "witness" })],
    });
    await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(createStandalonePerson).toHaveBeenCalledWith(TREE, {
      name: "Anna Wilterdink",
      gender: "M",
    });
  });

  it("writes an edge between two people who were both already in the tree", async () => {
    const p = plan({
      persons: [
        item("p1", {
          suggestion: { kind: "match", personId: "a" },
          candidates: [candidate("a")],
        }),
        item("p2", {
          suggestion: { kind: "match", personId: "b" },
          candidates: [candidate("b")],
        }),
      ],
      relations: [
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "", marriageDateRaw: "", marriagePlace: "" },
      ],
    });
    await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(addRelation).toHaveBeenCalledWith(TREE, "a", "b", "parent_child");
  });

  it("treats an edge that already exists as success", async () => {
    addRelation.mockResolvedValue({
      ok: false,
      error: "duplicate",
      message: "That relation already exists.",
    });
    const p = plan({
      persons: [
        item("p1", { suggestion: { kind: "match", personId: "a" }, candidates: [candidate("a")] }),
        item("p2", { suggestion: { kind: "match", personId: "b" }, candidates: [candidate("b")] }),
      ],
      relations: [
        { kind: "parent_child", person1Ref: "p1", person2Ref: "p2", note: "", marriageDateRaw: "", marriagePlace: "" },
      ],
    });
    const summary = await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(summary.failed).toBe(0);
    expect(summary.results.some((r) => r.kind === "relation" && r.status === "applied")).toBe(true);
  });

  it("records the marriage on a partner edge when the record is the marriage", async () => {
    const p = plan({
      persons: [
        item("p1", { suggestion: { kind: "match", personId: "a" }, candidates: [candidate("a")] }),
        item("p2", { suggestion: { kind: "match", personId: "b" }, candidates: [candidate("b")] }),
      ],
      relations: [
        {
          kind: "partner",
          person1Ref: "p1",
          person2Ref: "p2",
          note: "",
          marriageDateRaw: "12-03-1897",
          marriagePlace: "Aalten",
        },
      ],
    });
    await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(updateRelationDetails).toHaveBeenCalledWith(
      TREE,
      "a",
      "b",
      expect.objectContaining({
        relationshipType: "married",
        marriageDateRaw: "12-03-1897",
        marriagePlace: "Aalten",
      }),
      ["relationshipType", "marriageDateRaw", "marriagePlace"]
    );
  });

  it("keeps going when one item fails", async () => {
    createLifeEvent
      .mockResolvedValueOnce({ ok: false, error: "unknown", message: "nope" })
      .mockResolvedValueOnce({ ok: true });
    const p = plan({
      persons: [item("p1")],
      events: [
        { personRef: "p1", eventKind: "baptism", eventDateRaw: "", placeText: "", profession: "", residence: "", info: "" },
        { personRef: "p1", eventKind: "profession", eventDateRaw: "", placeText: "", profession: "wagenmaker", residence: "", info: "" },
      ],
    });
    const summary = await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(createLifeEvent).toHaveBeenCalledTimes(2);
    expect(summary.failed).toBe(1);
    expect(summary.applied).toBeGreaterThan(0);
  });

  it("cites everyone it touched, once each", async () => {
    const p = plan({
      persons: [
        item("p1", { suggestion: { kind: "match", personId: "a" }, candidates: [candidate("a")] }),
        item("p2"),
      ],
    });
    await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    expect(createSourceWithCitations).toHaveBeenCalledWith(TREE, {
      title: "Doopinschrijving",
      citation: "…",
      url: "",
      scanId: "scan-1",
      // p2 had no edge to hang off, so they arrived standalone.
      personIds: ["a", "solo-1"],
    });
  });

  it("writes nothing at all for a person the reviewer skipped", async () => {
    const p = plan({ persons: [item("p1")] });
    const selections = defaultSelections(p, "review");
    selections.persons.p1 = { decision: { kind: "skip" }, overwrite: [] };
    const summary = await applyReviewPlan(TREE, p, selections);
    expect(createPersonAndLink).not.toHaveBeenCalled();
    expect(createStandalonePerson).not.toHaveBeenCalled();
    expect(createSourceWithCitations).not.toHaveBeenCalled();
    expect(summary.resolved).toEqual({});
  });

  it("reports a lost update instead of swallowing it", async () => {
    mockFetch({ updateOk: false });
    const p = plan({
      persons: [
        item("p1", {
          suggestion: { kind: "match", personId: "a" },
          candidates: [candidate("a")],
          fieldUpdates: { birthPlace: "Aalten" },
        }),
      ],
    });
    const summary = await applyReviewPlan(TREE, p, defaultSelections(p, "review"));
    const fields = summary.results.find((r) => r.kind === "fields");
    expect(fields?.status).toBe("failed");
    expect(fields?.message).toContain("Someone else");
  });
});
