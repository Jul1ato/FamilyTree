import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposedPersonFields } from "@/lib/ai/proposals";
import type { PersonEdits } from "@/app/t/[treeId]/tree/[personId]/actions";
import type {
  MatchCandidate,
  PersonSnapshot,
  ReviewPersonItem,
  ReviewPlan,
} from "../plan";

// The browser applier submits one atomic approval. Database rollback, permissions,
// and concurrency are exercised by supabase/tests/records-research.sql.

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
  it("commits the whole selection in one authenticated request", async () => {
    const summary = { results: [{kind:"source",name:"Record",status:"applied"}], applied:1,skipped:0,failed:0,resolved:{},treeChanged:true,sourceId:"source-1" };
    const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({ok:true,summary})});
    vi.stubGlobal("fetch",fetcher);
    const p=plan({persons:[item("p1")]});
    expect(await applyReviewPlan(TREE,p,defaultSelections(p,"review"))).toEqual(summary);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(`/api/trees/${TREE}/records/approve`);
    expect(createPersonAndLink).not.toHaveBeenCalled();
    expect(createSourceWithCitations).not.toHaveBeenCalled();
  });
  it("does not attempt partial fallback writes when approval fails", async () => {
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:false,json:async()=>({ok:false,error:"stale_review"})}));
    const p=plan({persons:[item("p1")]});
    const result=await applyReviewPlan(TREE,p,defaultSelections(p,"review"));
    expect(result.applied).toBe(0);expect(result.failed).toBe(1);expect(result.treeChanged).toBe(false);
    expect(result.results[0].message).toBe("stale_review");
    expect(createStandalonePerson).not.toHaveBeenCalled();
  });
});
