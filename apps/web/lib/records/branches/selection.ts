import { ApprovalInput, approvalPayload } from "../research/approval";
import { BranchSelections, type BranchProposal } from "./contracts";

/** Compile only values from the saved evidence. Browser-supplied facts never enter writes. */
export function branchOperations(p: BranchProposal, raw: BranchSelections) {
  const s = BranchSelections.parse(raw);
  const chosen = p.identities.filter((i) =>
    ["create", "match"].includes(s.identities[i.id]?.decision),
  );
  if (!chosen.length || chosen.length > 20) throw new Error("select_people");
  const chosenIds = new Set(chosen.map((i) => i.id));
  const seen = new Set<string>();
  for (const i of chosen) {
    const c = s.identities[i.id];
    if (!c.confirmed) throw new Error("confirm_identity");
    if (c.decision === "match") {
      if (!i.candidates.some((x) => x.personId === c.personId))
        throw new Error("invalid_candidate");
      if (seen.has(c.personId!)) throw new Error("same_person_selected_twice");
      seen.add(c.personId!);
    }
    if (c.decision === "create" && !c.fields.name)
      throw new Error("name_required");
    for (const [f, e] of Object.entries(c.fields))
      if (!i.fields[f]?.some((v) => v.evidenceId === e))
        throw new Error("unknown_field_evidence");
    if (c.overwrite.some((f) => !c.fields[f]))
      throw new Error("invalid_overwrite");
  }
  const edges = p.relations.filter((r) => s.relations.includes(r.id));
  if (new Set(s.relations).size !== edges.length)
    throw new Error("unknown_relationship");
  if (
    new Set(s.events).size !==
    p.events.filter((e) => s.events.includes(e.id)).length
  )
    throw new Error("unknown_event");
  for (const r of edges)
    if (
      !chosenIds.has(r.person1Ref) ||
      !chosenIds.has(r.person2Ref) ||
      !r.claimIds.length
    )
      throw new Error("invalid_dependency");
  const roots = chosen.filter(
    (i) =>
      s.identities[i.id].decision === "match" &&
      s.identities[i.id].personId === p.anchorId,
  );
  if (!roots.length) throw new Error("confirm_starting_ancestor");
  const reached = new Set(roots.map((i) => i.id));
  for (let n = 0; n < 20; n++)
    for (const r of edges)
      if (reached.has(r.person1Ref) || reached.has(r.person2Ref)) {
        reached.add(r.person1Ref);
        reached.add(r.person2Ref);
      }
  if (chosen.some((i) => !reached.has(i.id)))
    throw new Error("disconnected_branch");
  // Detect cycles across sources before any database write (pedigree collapse remains legal).
  const visiting = new Set<string>(),
    visited = new Set<string>();
  const ancestors = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const parent of new Set(
      edges
        .filter((r) => r.kind === "parent_child" && r.person1Ref === id)
        .map((r) => r.person2Ref),
    ))
      if (ancestors(parent)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  if (chosen.some((i) => ancestors(i.id))) throw new Error("ancestry_cycle");
  const eventsSeen = new Set<string>();
  return p.sources.flatMap((e) => {
    if (!e.plan) return [];
    const persons = chosen.filter((i) =>
      i.mentions.some((m) => m.evidenceId === e.id),
    );
    if (!persons.length) return [];
    const plan = {
      persons: persons.map((i) => ({
        ref: i.id,
        fieldUpdates: Object.fromEntries(
          Object.entries(s.identities[i.id].fields)
            .filter(([, source]) => source === e.id)
            .map(([f]) => [
              f,
              i.fields[f].find((v) => v.evidenceId === e.id)!.value,
            ]),
        ),
        candidates: i.candidates,
      })),
      relations: edges.filter((r) => r.evidenceId === e.id),
      events: p.events
        .filter((v) => v.evidenceId === e.id && s.events.includes(v.id))
        .filter((v) => {
          if (!chosenIds.has(v.personRef))
            throw new Error("invalid_dependency");
          const key = JSON.stringify([
            v.personRef,
            v.eventKind,
            v.eventDateRaw,
            v.placeText,
            v.profession,
            v.residence,
            v.info,
          ]);
          if (eventsSeen.has(key)) return false;
          eventsSeen.add(key);
          return true;
        }),
      provenance: e.plan.provenance,
    };
    // A new identity may first appear in a different source from the selected name.
    for (const person of plan.persons) {
      const i = persons.find((i) => i.id === person.ref)!;
      person.fieldUpdates.alive = false;
      if (s.identities[i.id].decision === "create" && !person.fieldUpdates.name)
        person.fieldUpdates.name = i.fields.name.find(
          (v) => v.evidenceId === s.identities[i.id].fields.name,
        )!.value;
    }
    const input = ApprovalInput.parse({
      plan,
      selections: {
        persons: Object.fromEntries(
          persons.map((i) => [
            i.id,
            {
              decision:
                s.identities[i.id].decision === "match"
                  ? { kind: "match", personId: s.identities[i.id].personId }
                  : { kind: "create" },
              overwrite: s.identities[i.id].overwrite.filter(
                (f) =>
                  f in plan.persons.find((p) => p.ref === i.id)!.fieldUpdates,
              ),
            },
          ]),
        ),
        relations: plan.relations.map((_, n) => n),
        events: plan.events.map((_, n) => n),
        source: e.plan.source,
      },
    });
    return [
      {
        evidenceId: e.id,
        version: e.version,
        sourceKey: e.hit.key,
        input: approvalPayload(input),
        relationClaims: plan.relations.map((r) => ({
          person1Ref: r.person1Ref,
          person2Ref: r.person2Ref,
          kind: r.kind,
          claimIds: r.claimIds,
        })),
      },
    ];
  });
}
