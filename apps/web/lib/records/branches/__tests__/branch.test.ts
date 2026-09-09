import { describe, it, expect } from "vitest";
import { reconstructBranch, originKey } from "../reconstruct";
import { emptyBranchSelections } from "../contracts";
import { branchOperations } from "../selection";
import { discoveryPriority } from "../priority";
import { anchor, person, evidence, selected } from "./fixtures";
describe("multi-source branch reconstruction", () => {
  it("allows an explicit reviewed identity group despite contradictory dates", () => {
    const a = evidence(1),
      b = evidence(2, "1840-01-01");
    const p = reconstructBranch(
      [a, b],
      anchor,
      [],
      [[`${a.id}:p1`, `${b.id}:p1`]],
    );
    const jan = p.identities.find((i) => i.name === "Jan Example")!;
    expect(jan.mentions).toHaveLength(2);
    expect(jan.conflicts).toContain("birthDateRaw");
    expect(
      emptyBranchSelections(p).identities[jan.id].fields.birthDateRaw,
    ).toBeUndefined();
  });
  it("refuses to combine explicitly related source participants", () => {
    const a = evidence(1);
    expect(() =>
      reconstructBranch([a], anchor, [], [[`${a.id}:p1`, `${a.id}:p2`]]),
    ).toThrow("conflicting_participants_cannot_merge");
  });
  it("excludes a superseded reading until its source is refreshed", () => {
    const a = evidence(1);
    a.superseded = true;
    expect(reconstructBranch([a], anchor).identities).toEqual([]);
  });

  it("represents repeated people once without promoting identity confidence", () => {
    const { p } = selected();
    expect(p.identities).toHaveLength(2);
    expect(p.identities[0].mentions).toHaveLength(2);
    expect(p.relations).toHaveLength(2);
    expect(p.originCount).toBe(2);
    expect(emptyBranchSelections(p).relations).toEqual([]);
    expect(
      emptyBranchSelections(p).identities[p.identities[0].id].decision,
    ).toBe("unresolved");
  });
  it("keeps contradictory birth years separate", () => {
    const p = reconstructBranch(
      [evidence(1), evidence(2, "1840-01-01")],
      anchor,
    );
    expect(p.identities.filter((i) => i.name === "Jan Example")).toHaveLength(
      2,
    );
  });
  it("never groups two distinct participants from the same source", () => {
    const e = evidence(1, "1850-01-01", "Jan Example");
    const p = reconstructBranch([e], anchor);
    expect(p.identities).toHaveLength(2);
  });
  it("supports separating an inferred group for human review", () => {
    const e = evidence(1),
      p = reconstructBranch([e, evidence(2)], anchor, [`${e.id}:p1`]);
    expect(p.identities.filter((i) => i.name === "Jan Example")).toHaveLength(
      2,
    );
  });
  it("does not turn mirrored records into independent corroboration", () => {
    const a = evidence(1),
      b = evidence(2);
    b.plan!.record.registrationNumber = a.plan!.record.registrationNumber;
    expect(originKey(a)).toBe(originKey(b));
    expect(reconstructBranch([a, b], anchor).originCount).toBe(1);
  });
  it("uses latest evidence and excludes external trees and undated records", () => {
    const a = evidence(1),
      b = structuredClone(a);
    b.version = 2;
    b.id = "eeeeeeee-0000-4000-8000-000000000003";
    const external = evidence(4);
    external.hit.origin = "external_tree";
    const undated = evidence(5);
    undated.plan!.record.recordDateRaw = "";
    undated.hit.dateRaw = "";
    expect(
      reconstructBranch([a, b, external, undated], anchor).sources.map(
        (e) => e.id,
      ),
    ).toEqual([b.id]);
  });
  it("requires direct relationship evidence rather than counting documents", () => {
    const e = evidence(1);
    e.claims = e.claims.filter((c) => c.field !== "relationship");
    expect(reconstructBranch([e], anchor).relations).toEqual([]);
  });
  it("compiles source-based operations with one shared ref per identity", () => {
    const { p, s } = selected(),
      ops = branchOperations(p, s);
    expect(ops).toHaveLength(2);
    expect(ops[0].input.persons.map((p) => p.ref)).toEqual(
      ops[1].input.persons.map((p) => p.ref),
    );
    expect(ops[0].relationClaims[0].claimIds).toHaveLength(1);
  });
  it("rejects unconfirmed identity and disconnected selected people", () => {
    const { p, s } = selected();
    s.identities[p.identities[1].id].confirmed = false;
    expect(() => branchOperations(p, s)).toThrow("confirm_identity");
    s.identities[p.identities[1].id].confirmed = true;
    s.relations = [];
    expect(() => branchOperations(p, s)).toThrow("disconnected_branch");
  });
  it("rejects fabricated evidence IDs and unselected relationship endpoints", () => {
    const { p, s } = selected();
    s.identities[p.identities[0].id].fields.name =
      "ffffffff-0000-4000-8000-000000000001";
    expect(() => branchOperations(p, s)).toThrow("unknown_field_evidence");
    const b = selected();
    b.s.identities[b.p.identities[1].id].decision = "skip";
    expect(() => branchOperations(b.p, b.s)).toThrow("invalid_dependency");
  });
  it("requires an explicit connection to the starting ancestor", () => {
    const { p, s } = selected();
    s.identities[p.identities[0].id].decision = "create";
    expect(() => branchOperations(p, s)).toThrow("confirm_starting_ancestor");
  });
  it("rejects cyclic ancestry across sources", () => {
    const { p, s } = selected();
    p.relations[1] = {
      ...p.relations[1],
      person1Ref: p.relations[0].person2Ref,
      person2Ref: p.relations[0].person1Ref,
    };
    expect(() => branchOperations(p, s)).toThrow("ancestry_cycle");
  });
  it("prioritizes eligible ancestors and excludes living, hidden, or researched people", () => {
    const rows = [
      person,
      { ...person, id: "living", alive: true },
      { ...person, id: "hidden", hidden: true },
      { ...person, id: "done" },
    ];
    const priority = discoveryPriority(rows, [], new Set(["done"]), anchor);
    expect(priority).toHaveLength(1);
    expect(priority[0].reasons).toContain("missing_parents");
  });
});
