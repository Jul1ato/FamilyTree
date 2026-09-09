import { fold } from "@/lib/text/fold";
import { yearOf } from "../match";
import type { Evidence } from "../research/contracts";
import type { BranchProposal, BranchIdentity } from "./contracts";

/** Only an established archival reference collapses copies; a shared name never does. */
export function originKey(e: Evidence): string {
  const r = e.plan?.record;
  return r?.archiveOrSource && r.registrationNumber
    ? `${fold(r.archiveOrSource)}:${r.registrationNumber.trim()}:${r.recordDateRaw}:${r.recordType}`
    : e.hit.key;
}
export function historicalEvidence(e: Evidence): boolean {
  const year = yearOf(e.plan?.record.recordDateRaw || e.hit.dateRaw);
  return (
    !e.superseded &&
    e.hit.origin !== "external_tree" &&
    !!e.plan &&
    ["birth", "marriage", "death"].includes(e.plan.record.recordType) &&
    year !== null &&
    year >= 1800 &&
    year <= 1899 &&
    !e.plan.record.persons.some((p) => (yearOf(p.birthDateRaw) ?? 0) > 1899)
  );
}
/** Conservative, inspectable candidate groups, not promoted identity conclusions. */
export function reconstructBranch(
  rows: Evidence[],
  anchorId: string,
  split: string[] = [],
  merged: string[][] = [],
): BranchProposal {
  const latest = new Map<string, Evidence>();
  for (const e of rows)
    if (!latest.has(e.hit.key) || latest.get(e.hit.key)!.version < e.version)
      latest.set(e.hit.key, e);
  const sources = [...latest.values()].filter(
    (e) => e.plan && historicalEvidence(e),
  );
  const mentions = sources.flatMap((e) =>
    e.plan!.persons.map((p) => ({ e, p, id: `${e.id}:${p.ref}` })),
  );
  const relativeKeys = (m: (typeof mentions)[number]) =>
    m.e.plan!.relations.flatMap((r) => {
      const ref =
        r.person1Ref === m.p.ref
          ? r.person2Ref
          : r.person2Ref === m.p.ref
            ? r.person1Ref
            : null;
      const relative = m.e.plan!.persons.find((p) => p.ref === ref);
      return relative
        ? [
            `${r.kind}:${r.person1Ref === m.p.ref ? "out" : "in"}:${fold(relative.displayName)}`,
          ]
        : [];
    });
  function compatible(
    a: (typeof mentions)[number],
    b: (typeof mentions)[number],
  ) {
    if (a.e.id === b.e.id || split.includes(a.id) || split.includes(b.id))
      return false;
    if (
      !fold(a.p.displayName) ||
      fold(a.p.displayName) !== fold(b.p.displayName)
    )
      return false;
    const af = a.p.fieldUpdates,
      bf = b.p.fieldUpdates;
    for (const field of ["birthDateRaw", "deathDateRaw"] as const) {
      const x = yearOf(af[field]),
        y = yearOf(bf[field]);
      if (x !== null && y !== null && x !== y) return false;
    }
    if (
      af.gender &&
      bf.gender &&
      af.gender !== "X" &&
      bf.gender !== "X" &&
      af.gender !== bf.gender
    )
      return false;
    const exactBirth =
      !!af.birthDateRaw &&
      /^\d{4}-\d{2}-\d{2}$/.test(af.birthDateRaw) &&
      af.birthDateRaw === bf.birthDateRaw;
    return (
      exactBirth || relativeKeys(a).some((k) => relativeKeys(b).includes(k))
    );
  }
  const groups: (typeof mentions)[] = [];
  for (const m of mentions) {
    // Complete-link grouping prevents an ambiguous intermediate mention joining namesakes.
    const group = groups.find((g) => g.every((other) => compatible(m, other)));
    if (group) group.push(m);
    else groups.push([m]);
  }
  for (const refs of merged) {
    const matches = groups.filter((g) => g.some((m) => refs.includes(m.id)));
    if (matches.length < 2) continue;
    const combined = matches.flat();
    // Two explicitly related participants cannot become one identity.
    if (
      combined.some((m) =>
        m.e.plan!.relations.some(
          (r) =>
            combined.some(
              (other) => other.e.id === m.e.id && other.p.ref === r.person1Ref,
            ) &&
            combined.some(
              (other) => other.e.id === m.e.id && other.p.ref === r.person2Ref,
            ),
        ),
      )
    )
      throw new Error("conflicting_participants_cannot_merge");
    for (const group of matches) groups.splice(groups.indexOf(group), 1);
    groups.push(combined);
  }
  const map = new Map<string, string>();
  const identities: BranchIdentity[] = groups.map((g) => {
    const id = g[0].id;
    g.forEach((m) => map.set(m.id, id));
    const fields: BranchIdentity["fields"] = {};
    for (const m of g)
      for (const [f, v] of Object.entries(m.p.fieldUpdates)) {
        if (
          v !== undefined &&
          v !== null &&
          v !== "" &&
          (typeof v === "string" || typeof v === "boolean")
        )
          (fields[f] ??= []).push({ evidenceId: m.e.id, value: v });
      }
    // Every participant in these nineteenth-century records is historical, including parents.
    fields.alive = g.map((m) => ({ evidenceId: m.e.id, value: false }));
    const candidates = [
      ...new Map(
        g.flatMap((m) => m.p.candidates).map((c) => [c.personId, c]),
      ).values(),
    ];
    return {
      id,
      name: g[0].p.displayName,
      mentions: g.map((m) => ({ evidenceId: m.e.id, ref: m.p.ref })),
      candidates,
      alternatives: [],
      conflicts: Object.entries(fields)
        .filter(([, v]) => new Set(v.map((x) => String(x.value))).size > 1)
        .map(([f]) => f),
      fields,
    };
  });
  for (const i of identities)
    i.alternatives = identities
      .filter((j) => j.id !== i.id && fold(j.name) === fold(i.name))
      .map((j) => j.id);
  const relations = sources.flatMap((e) =>
    e.plan!.relations.flatMap((r, index) => {
      const one = map.get(`${e.id}:${r.person1Ref}`),
        two = map.get(`${e.id}:${r.person2Ref}`);
      const claimIds = e.claims
        .filter(
          (c) =>
            c.field === "relationship" &&
            (() => {
              try {
                const v = JSON.parse(c.original);
                return (
                  v.kind === r.kind &&
                  v.person1Ref === r.person1Ref &&
                  v.person2Ref === r.person2Ref
                );
              } catch {
                return false;
              }
            })(),
        )
        .map((c) => c.id);
      return one && two && one !== two && claimIds.length
        ? [
            {
              ...r,
              id: `${e.id}:r:${index}`,
              evidenceId: e.id,
              person1Ref: one,
              person2Ref: two,
              claimIds,
            },
          ]
        : [];
    }),
  );
  // Bound the proposed family around every possible anchor; approval requires an explicit anchor match.
  const roots = identities
    .filter((i) => i.candidates.some((c) => c.personId === anchorId))
    .map((i) => i.id);
  const included = new Set(roots);
  let level = roots;
  for (let depth = 0; depth < 2; depth++) {
    level = relations
      .filter((r) => r.kind === "parent_child" && level.includes(r.person1Ref))
      .map((r) => r.person2Ref);
    level.forEach((id) => included.add(id));
  }
  const ancestors = new Set(included);
  relations
    .filter(
      (r) =>
        r.kind === "partner" &&
        (ancestors.has(r.person1Ref) || ancestors.has(r.person2Ref)),
    )
    .forEach((r) => {
      included.add(r.person1Ref);
      included.add(r.person2Ref);
    });
  const parents = new Set(
    relations
      .filter((r) => r.kind === "parent_child" && roots.includes(r.person1Ref))
      .map((r) => r.person2Ref),
  );
  relations
    .filter((r) => r.kind === "parent_child" && parents.has(r.person2Ref))
    .forEach((r) => included.add(r.person1Ref));
  const warnings: string[] = [];
  if (!roots.length)
    warnings.push(
      "No record participant has a candidate connection to the starting ancestor. Inspect another record or refresh its candidates.",
    );
  const bounded = identities.filter((i) => included.has(i.id));
  if (bounded.length > 20)
    warnings.push(
      "This proposal is limited to 20 identities. Research the remaining relatives separately.",
    );
  const kept = bounded.slice(0, 20),
    ids = new Set(kept.map((i) => i.id));
  if (rows.length > sources.length)
    warnings.push(
      "Only the latest nineteenth-century record readings are included. Other evidence remains in the investigation.",
    );
  return {
    schemaVersion: 1,
    separatedMentions: split,
    mergedMentions: merged,
    anchorId,
    identities: kept,
    sources,
    relations: relations.filter(
      (r) => ids.has(r.person1Ref) && ids.has(r.person2Ref),
    ),
    events: sources.flatMap((e) =>
      e.plan!.events.flatMap((v, n) => {
        const id = map.get(`${e.id}:${v.personRef}`);
        return id && ids.has(id)
          ? [{ ...v, personRef: id, id: `${e.id}:e:${n}`, evidenceId: e.id }]
          : [];
      }),
    ),
    warnings,
    originCount: new Set(sources.map(originKey)).size,
  };
}
