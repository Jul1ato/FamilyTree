import { describe, expect, it } from "vitest";
import { assessFacts, groupSupportingSources, factsForPerson } from "../facts";
import type { HintListItem } from "../hint-display";
import type { ReviewPlan } from "../plan";
const hint = (id: string, overrides: Partial<HintListItem> = {}): HintListItem => ({
  id, personId: "person", personName: "Jan", score: 85, externalId: `archive:${id}`, url: `https://example.test/${id}`,
  summary: { eventtype: "Birth", eventplace: "Delft", birth_year: 1850, matched_name: "Jan", sourcetype: "Birth register", archive: "Archive" },
  alsoFor: [], foundAt: "2026-01-01", explanation: null, explanationLocale: null, ...overrides,
});
describe("supporting sources", () => {
  it("shows five agreeing sources as one fact without dropping their identities", () => {
    const rows = Array.from({ length: 5 }, (_, i) => hint(String(i), { facts: assessFacts({ birthPlace: i % 2 ? " DELFT  " : "Delft" }, { birthPlace: "Delft" }) }));
    const groups = groupSupportingSources(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0].sourceCount).toBe(5);
    expect(groups[0].rows).toEqual(rows);
  });
  it("keeps different dates, conflicting places and people separate", () => {
    const rows = [hint("1", { facts: assessFacts({ birthPlace: "Delft", birthDateRaw: "1850" }, {}) }),
      hint("2", { facts: assessFacts({ birthPlace: "Delft", birthDateRaw: "1851" }, {}) }),
      hint("3", { facts: assessFacts({ birthPlace: "Leiden" }, { birthPlace: "Delft" }) }), hint("4", { personId: "other" })];
    expect(groupSupportingSources(rows)).toHaveLength(4);
  });
  it("groups summaries as related events, never established birthplace facts", () => {
    const rows = [hint("1"), hint("2"), hint("3", { summary: { ...hint("x").summary, eventtype: "Marriage" } })];
    const groups = groupSupportingSources(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0].facts).toEqual([]);
  });
  it("keeps incomplete summaries and weak identity matches separate", () => {
    expect(groupSupportingSources([hint("1", { score: 25 }), hint("2", { score: 25 })])).toHaveLength(2);
    expect(groupSupportingSources([hint("1", { summary: { ...hint("x").summary, eventplace: "" } }), hint("2")])).toHaveLength(2);
  });
  it("recounts remaining sources after an individual decision", () => {
    const rows = [hint("1"), hint("2"), hint("3")];
    expect(groupSupportingSources(rows.filter(h => h.id !== "2"))[0].sourceCount).toBe(2);
  });
  it("reassesses against current tree facts and handles date precision", () => {
    expect(assessFacts({ birthPlace: "Delft" }, { birthPlace: "Leiden" })[0].status).toBe("conflict");
    expect(assessFacts({ birthPlace: "Delft" }, { birthPlace: "Delft" })[0].status).toBe("recorded");
    expect(assessFacts({ birthDateRaw: "01-02-1850" }, { birthDateRaw: "1850-02-01" })[0].status).toBe("recorded");
    expect(assessFacts({ birthDateRaw: "1850-02-01" }, { birthDateRaw: "1850" })[0].status).toBe("new");
  });
  it("does not persist assertions for an uncertain match", () => {
    const plan = { persons: [{ unambiguous: false, suggestion: { kind: "match", personId: "person" }, fieldUpdates: { birthPlace: "Delft" } }] } as ReviewPlan;
    expect(factsForPerson(plan, "person")).toBeNull();
  });
});
