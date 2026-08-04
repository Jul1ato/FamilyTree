import { describe, test, expect } from "vitest";
import { buildChatTools, buildSystemPrompt, type TreeRole } from "../chat-tools";
import { buildIndexes } from "@/lib/tree/indexes";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import type { ProposedEdit } from "../proposals";

// The chat's read tools are pure functions over a payload the route
// already fetched under the caller's RLS, so they are testable without
// a database — and worth testing, because the two properties below are
// invisible until they fail in front of a family:
//
//   * a read-only member is never even offered the edit tool
//   * a hallucinated or cross-tree person id dies at the tool boundary
//     instead of reaching a mutation

function person(over: Partial<TreePerson> & { id: string }): TreePerson {
  return {
    name: "Test Person",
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
    notes: null,
    isPlaceholder: false,
    hidden: false,
    avatarPath: null,
    avatarUrl: null,
    updatedAt: "",
    ...over,
  };
}

const WILLEM = person({
  id: "11111111-1111-1111-1111-111111111111",
  name: "Willem de Groot",
  firstName: "Willem",
  surname: "de Groot",
  birth: "1841",
  birthPlace: "Winterswijk",
  alive: false,
});
const GEERTRUI = person({
  id: "22222222-2222-2222-2222-222222222222",
  name: "Geertruï Bröker",
  firstName: "Geertruï",
  surname: "Bröker",
  birth: "1845",
  birthPlace: "Aalten",
  alive: false,
});
const CHILD = person({
  id: "33333333-3333-3333-3333-333333333333",
  name: "Hendrik de Groot",
  firstName: "Hendrik",
  surname: "de Groot",
  birth: "1870",
  alive: true,
});

const PAYLOAD: TreePayload = {
  persons: [WILLEM, GEERTRUI, CHILD],
  relations: [
    // parent_child: person1 is the CHILD, person2 the PARENT.
    [CHILD.id, WILLEM.id, 3, null, null, null, null, null],
    [CHILD.id, GEERTRUI.id, 3, null, null, null, null, null],
    [WILLEM.id, GEERTRUI.id, 1, "1868", "Winterswijk", null, null, "married"],
  ],
};

function toolsFor(role: TreeRole, proposals: ProposedEdit[] = []) {
  return buildChatTools({
    payload: PAYLOAD,
    indexes: buildIndexes(PAYLOAD),
    treeId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    role,
    // Only get_person_dossier touches the client; the tests below don't.
    db: null as unknown as SupabaseClient,
    proposals,
  });
}

function names(role: TreeRole): string[] {
  return toolsFor(role).map((tool) => (tool as { name: string }).name);
}

/** Runs a tool by name and parses its JSON result. */
async function call(
  role: TreeRole,
  name: string,
  input: unknown,
  proposals: ProposedEdit[] = []
): Promise<Record<string, unknown>> {
  const tool = toolsFor(role, proposals).find(
    (candidate) => (candidate as { name: string }).name === name
  ) as { run: (args: unknown) => Promise<string> } | undefined;
  if (!tool) throw new Error(`no tool named ${name}`);
  return JSON.parse(await tool.run(input)) as Record<string, unknown>;
}

describe("tool availability by role", () => {
  test("a viewer is not offered the edit tool at all", () => {
    expect(names("viewer")).not.toContain("propose_edit");
  });

  test("editors, admins and owners are", () => {
    for (const role of ["editor", "admin", "owner"] as const) {
      expect(names(role)).toContain("propose_edit");
    }
  });

  test("every role gets the same read tools, in the same order", () => {
    const viewer = names("viewer");
    expect(viewer).toEqual([
      "search_persons",
      "get_person_dossier",
      "get_relatives",
      "find_relationship_path",
      "get_tree_stats",
      "list_place_residents",
    ]);
    // Prompt caching is a prefix match over the tool block: the editor
    // list must be the viewer list plus one, not a reshuffle.
    expect(names("editor")).toEqual([...viewer, "propose_edit"]);
  });
});

describe("search_persons", () => {
  test("matches a surname regardless of case", async () => {
    const result = await call("viewer", "search_persons", { query: "DE GROOT" });
    expect(result.count).toBe(2);
  });

  test("matches through diacritics — 'broker' finds 'Bröker'", async () => {
    const result = await call("viewer", "search_persons", { query: "broker" });
    expect((result.persons as Array<{ name: string }>)[0].name).toBe(
      "Geertruï Bröker"
    );
  });

  test("birthYear narrows the result", async () => {
    const result = await call("viewer", "search_persons", {
      query: "de Groot",
      birthYear: "1870",
    });
    expect(result.count).toBe(1);
  });

  test("an empty query is refused rather than returning the whole tree", async () => {
    const result = await call("viewer", "search_persons", { query: "  " });
    expect(result.error).toBeDefined();
  });
});

describe("find_relationship_path", () => {
  test("finds a child through their parent", async () => {
    const result = await call("viewer", "find_relationship_path", {
      fromPersonId: CHILD.id,
      toPersonId: WILLEM.id,
    });
    expect(result.found).toBe(true);
    expect((result.hops as unknown[]).length).toBe(1);
  });

  test("says so plainly when there is no link", async () => {
    const stranger = person({ id: "44444444-4444-4444-4444-444444444444" });
    const payload: TreePayload = {
      persons: [...PAYLOAD.persons, stranger],
      relations: PAYLOAD.relations,
    };
    const tool = buildChatTools({
      payload,
      indexes: buildIndexes(payload),
      treeId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      role: "viewer",
      db: null as unknown as SupabaseClient,
      proposals: [],
    }).find((c) => (c as { name: string }).name === "find_relationship_path") as {
      run: (args: unknown) => Promise<string>;
    };
    const result = JSON.parse(
      await tool.run({ fromPersonId: CHILD.id, toPersonId: stranger.id })
    ) as { found: boolean };
    expect(result.found).toBe(false);
  });

  test("an unknown id is an error, not a fabricated path", async () => {
    const result = await call("viewer", "find_relationship_path", {
      fromPersonId: CHILD.id,
      toPersonId: "99999999-9999-9999-9999-999999999999",
    });
    expect(result.error).toBeDefined();
  });
});

describe("propose_edit", () => {
  test("records a field update against a real person", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "update_person_fields",
        summary: "Set Willem's death place to Aalten.",
        personId: WILLEM.id,
        fields: { deathPlace: "Aalten" },
      },
      proposals
    );
    expect(result.recorded).toBe(true);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      kind: "update_person_fields",
      personId: WILLEM.id,
      fields: { deathPlace: "Aalten" },
    });
  });

  // The whole point of validating ids here: a model that invents a uuid,
  // or reuses one it saw in another tree, must not get a proposal card
  // in front of somebody's Confirm button.
  test("a person id that isn't in this payload is refused", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "update_person_fields",
        summary: "Change someone who isn't here.",
        personId: "99999999-9999-9999-9999-999999999999",
        fields: { deathPlace: "Aalten" },
      },
      proposals
    );
    expect(result.error).toBeDefined();
    expect(proposals).toHaveLength(0);
  });

  test("privacy and placeholder flags are not proposable", async () => {
    const proposals: ProposedEdit[] = [];
    await call(
      "editor",
      "propose_edit",
      {
        kind: "update_person_fields",
        summary: "Hide Willem.",
        personId: WILLEM.id,
        // Not in the schema; the filter below is the second line of
        // defence behind additionalProperties:false.
        fields: { hidden: true, isPlaceholder: true, notes: "kept" },
      },
      proposals
    );
    expect(proposals).toHaveLength(1);
    const fields = (proposals[0] as unknown as { fields: Record<string, unknown> })
      .fields;
    expect(fields).toEqual({ notes: "kept" });
  });

  test("an update with nothing recognisable to change is refused", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "update_person_fields",
        summary: "Do something.",
        personId: WILLEM.id,
        fields: { hidden: true },
      },
      proposals
    );
    expect(result.error).toBeDefined();
    expect(proposals).toHaveLength(0);
  });

  test("a relation to oneself is refused", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "add_relation",
        summary: "Marry Willem to himself.",
        person1Id: WILLEM.id,
        person2Id: WILLEM.id,
        relationKind: "partner",
      },
      proposals
    );
    expect(result.error).toBeDefined();
    expect(proposals).toHaveLength(0);
  });

  test("an unrecognised life-event kind is refused", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "add_life_event",
        summary: "Record something.",
        personId: WILLEM.id,
        eventKind: "abduction_by_aliens",
      },
      proposals
    );
    expect(result.error).toBeDefined();
    expect(proposals).toHaveLength(0);
  });

  test("a summary is required — the card has nothing to say without one", async () => {
    const proposals: ProposedEdit[] = [];
    const result = await call(
      "editor",
      "propose_edit",
      {
        kind: "update_person_fields",
        summary: "   ",
        personId: WILLEM.id,
        fields: { notes: "x" },
      },
      proposals
    );
    expect(result.error).toBeDefined();
    expect(proposals).toHaveLength(0);
  });
});

describe("buildSystemPrompt", () => {
  // Prompt caching is a prefix match, and this block carries the cache
  // marker. A timestamp or a focused-person id in here would silently
  // re-bill the whole prefix on every single turn.
  test("is byte-stable for the same inputs", () => {
    const a = buildSystemPrompt("nl", "editor", "De Groot");
    const b = buildSystemPrompt("nl", "editor", "De Groot");
    expect(a).toBe(b);
  });

  test("tells a viewer they cannot edit, and an editor how editing works", () => {
    expect(buildSystemPrompt("en", "viewer", "T")).toContain("read-only");
    expect(buildSystemPrompt("en", "viewer", "T")).not.toContain("propose_edit");
    expect(buildSystemPrompt("en", "editor", "T")).toContain("propose_edit");
  });

  test("never promises access to medical data", () => {
    for (const role of ["viewer", "editor", "owner"] as const) {
      expect(buildSystemPrompt("en", role, "T")).toMatch(/[Mm]edical/);
    }
  });
});
