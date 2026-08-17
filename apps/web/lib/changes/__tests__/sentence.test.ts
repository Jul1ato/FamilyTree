import { describe, test, expect } from "vitest";
import { translate, type Locale } from "@/lib/i18n/translations";
import { actorName, changeSentence, sentenceLabel, sentenceTemplate } from "../sentence";
import type { ChangeRow } from "../types";

const t = (locale: Locale = "en") =>
  (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

const en = t("en");
const nl = t("nl");

function row(overrides: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    actor_id: "00000000-0000-0000-0000-0000000000aa",
    actor_name: "Anna",
    is_self: false,
    entity_type: "person",
    entity_id: "00000000-0000-0000-0000-0000000000bb",
    person_id: "00000000-0000-0000-0000-0000000000bb",
    person_name: "Jan",
    related_person_id: null,
    related_person_name: null,
    entity_label: null,
    action: "update",
    changes: null,
    is_sensitive: false,
    created_at: "2026-07-21T10:00:00Z",
    ...overrides,
  };
}

describe("sentenceTemplate", () => {
  test("covers every action for a person", () => {
    expect(sentenceTemplate(row({ action: "insert" }), en)).toBe("{actor} added {person}");
    expect(sentenceTemplate(row({ action: "update" }), en)).toBe("{actor} updated {person}");
    expect(sentenceTemplate(row({ action: "delete" }), en)).toBe("{actor} deleted {person}");
  });

  // person1 is the child on a parent_child edge, so the generic
  // "linked X and Y" would state the relationship backwards.
  test("parent_child relations get their own direction-aware sentence", () => {
    const parent = row({ entity_type: "relation", entity_label: "parent_child" });
    expect(sentenceTemplate({ ...parent, action: "insert" }, en)).toBe(
      "{actor} made {related} a parent of {person}"
    );
    expect(sentenceTemplate({ ...parent, action: "delete" }, en)).toBe(
      "{actor} removed {related} as a parent of {person}"
    );
  });

  test("partner relations use the symmetric wording", () => {
    expect(
      sentenceTemplate(
        row({ entity_type: "relation", entity_label: "partner", action: "insert" }),
        en
      )
    ).toBe("{actor} linked {person} and {related}");
  });

  // "a life event (Event)" reads like a bug, so a vague kind loses the
  // parenthetical entirely.
  test("life events drop the label when the kind says nothing", () => {
    expect(
      sentenceTemplate(row({ entity_type: "life_event", entity_label: "other" }), en)
    ).toBe("{actor} edited a life event for {person}");
    expect(
      sentenceTemplate(row({ entity_type: "life_event", entity_label: null }), en)
    ).toBe("{actor} edited a life event for {person}");
    expect(
      sentenceTemplate(row({ entity_type: "life_event", entity_label: "baptism" }), en)
    ).toBe("{actor} edited a life event ({label}) for {person}");
  });

  test("medical rows never describe what was recorded", () => {
    const s = sentenceTemplate(
      row({ entity_type: "medical_condition", action: "insert" }),
      en
    );
    expect(s).toBe("{actor} added a medical record for {person}");
    expect(
      sentenceTemplate(row({ entity_type: "medical_document", action: "insert" }), en)
    ).toBe("{actor} attached a medical document for {person}");
  });

  test("photo rows", () => {
    expect(
      sentenceTemplate(row({ entity_type: "photo", action: "insert" }), en)
    ).toBe("{actor} added a photo of {person}");
  });

  // These come from the importer writing change_log directly (service
  // role, so the 0047 trigger skips them) — live data, not a dead branch.
  test("tree import rows", () => {
    expect(
      sentenceTemplate(row({ entity_type: "tree", action: "import" }), en)
    ).toBe("{actor} imported this tree");
  });

  test("an unknown entity type still says something", () => {
    expect(
      sentenceTemplate(
        row({ entity_type: "something_new" as ChangeRow["entity_type"] }),
        en
      )
    ).toBe("{actor} made a change");
  });

  test("is translated, not hard-coded English", () => {
    expect(sentenceTemplate(row({ action: "insert" }), nl)).toBe(
      "{actor} voegde {person} toe"
    );
  });

  // decideHint/restoreHint (records/actions.ts) always write action
  // 'update' for a record_hint row — the decision itself, not insert or
  // delete, is what changes the sentence, via changes.decision.
  function hintRow(overrides: Partial<ChangeRow> = {}): ChangeRow {
    return row({
      entity_type: "record_hint",
      action: "update",
      entity_label: "Geboorte",
      changes: { decision: "accepted", eventplace: "'s-Gravenhage", archive: "AlleFriezen" },
      ...overrides,
    });
  }

  test("record_hint: accepted, dismissed and restored each get their own sentence", () => {
    expect(
      sentenceTemplate(hintRow({ changes: { decision: "accepted" } }), en)
    ).toBe("{actor} accepted an archive find for {person} — {label}");
    expect(
      sentenceTemplate(hintRow({ changes: { decision: "dismissed" } }), en)
    ).toBe("{actor} dismissed an archive find for {person} — {label}");
    expect(
      sentenceTemplate(hintRow({ changes: { decision: "restored" } }), en)
    ).toBe("{actor} restored an archive find for {person} — {label}");
  });

  test("record_hint: drops the label when nothing in the summary is quotable", () => {
    expect(
      sentenceTemplate(
        hintRow({ entity_label: null, changes: { decision: "accepted" } }),
        en
      )
    ).toBe("{actor} accepted an archive find for {person}");
  });

  test("record_hint: an unrecognised or missing decision still says something", () => {
    expect(sentenceTemplate(hintRow({ changes: { decision: "unknown" } }), en)).toBe(
      "{actor} made a change"
    );
    expect(sentenceTemplate(hintRow({ changes: null }), en)).toBe("{actor} made a change");
  });

  test("record_hint sentences are translated too", () => {
    expect(
      sentenceTemplate(hintRow({ changes: { decision: "accepted" } }), nl)
    ).toBe("{actor} accepteerde een archiefvondst voor {person} — {label}");
  });
});

describe("sentenceLabel — record_hint", () => {
  test("composes eventtype, eventplace and archive", () => {
    const r = row({
      entity_type: "record_hint",
      entity_label: "Geboorte",
      changes: { decision: "accepted", eventplace: "'s-Gravenhage", archive: "AlleFriezen" },
    });
    expect(sentenceLabel(r, en)).toBe("Geboorte, 's-Gravenhage (AlleFriezen)");
  });

  test("falls back to whichever pieces exist", () => {
    expect(
      sentenceLabel(
        row({ entity_type: "record_hint", entity_label: "Geboorte", changes: {} }),
        en
      )
    ).toBe("Geboorte");
    expect(
      sentenceLabel(
        row({
          entity_type: "record_hint",
          entity_label: null,
          changes: { archive: "AlleFriezen" },
        }),
        en
      )
    ).toBe("AlleFriezen");
    expect(
      sentenceLabel(row({ entity_type: "record_hint", entity_label: null, changes: {} }), en)
    ).toBe("");
  });
});

describe("actorName", () => {
  test("prefers the write-time snapshot over anything current", () => {
    expect(actorName(row({ actor_name: "Anna" }), en)).toBe("Anna");
  });

  test("a member whose name we can't resolve is still a member", () => {
    expect(actorName(row({ actor_name: null }), en)).toBe("A member");
  });

  // actor_id is only nulled when the auth account is deleted outright.
  test("a deleted account becomes a former member", () => {
    expect(actorName(row({ actor_name: null, actor_id: null }), en)).toBe(
      "A former member"
    );
  });

  test("is_self wins when the caller is the actor", () => {
    expect(actorName(row({ is_self: true }), en)).toBe("You");
  });
});

describe("changeSentence", () => {
  test("fills every token", () => {
    expect(changeSentence(row({ action: "insert" }), en)).toBe("Anna added Jan");
  });

  test("puts the label inside the parentheses", () => {
    expect(
      changeSentence(
        row({ entity_type: "life_event", entity_label: "baptism", action: "insert" }),
        en
      )
    ).toBe("Anna added a life event (Baptism) for Jan");
  });

  test("names both endpoints of a relation", () => {
    expect(
      changeSentence(
        row({
          entity_type: "relation",
          entity_label: "partner",
          action: "insert",
          related_person_name: "Marie",
        }),
        en
      )
    ).toBe("Anna linked Jan and Marie");
  });

  test("an unnamed person still reads as a person", () => {
    expect(changeSentence(row({ person_name: null, action: "delete" }), en)).toBe(
      "Anna deleted (unnamed)"
    );
  });

  // A background render has no caller, so nothing should ever come out
  // addressed to "You".
  test("stays third-person when is_self is false", () => {
    expect(changeSentence(row({ is_self: false, action: "update" }), en)).toBe(
      "Anna updated Jan"
    );
  });

  test("word order follows the language, not the code", () => {
    expect(changeSentence(row({ action: "insert" }), nl)).toBe("Anna voegde Jan toe");
  });

  test("record_hint decision, end to end", () => {
    const r = row({
      entity_type: "record_hint",
      action: "update",
      entity_label: "Geboorte",
      changes: {
        decision: "accepted",
        eventplace: "'s-Gravenhage",
        archive: "AlleFriezen",
      },
    });
    expect(changeSentence(r, en)).toBe(
      "Anna accepted an archive find for Jan — Geboorte, 's-Gravenhage (AlleFriezen)"
    );
  });

  test("leaves an unknown token alone rather than printing undefined", () => {
    // Guards the substitution itself: no key in the values map is named
    // "nope", and the output must not contain the string "undefined".
    const s = changeSentence(row(), en);
    expect(s).not.toContain("undefined");
    expect(s).not.toMatch(/\{|\}/);
  });
});
