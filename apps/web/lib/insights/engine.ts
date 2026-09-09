import { metricMethod } from "./labels";
import type { TreePayload, TreePerson, TreeRelation } from "@/lib/tree/types";
import {
  relationKey,
  type DivorceEvent,
  type InsightsQuery,
  type Metric,
  type Report,
  type Scope,
  type Snapshot,
  type Topic,
} from "./types";

export const CALCULATION_VERSION = "1";
type Bounds = { low: Date; high: Date };
function utc(y: number, m: number, d: number) {
  const v = new Date(0);
  v.setUTCFullYear(y, m - 1, d);
  v.setUTCHours(0, 0, 0, 0);
  return v;
}
/** Strict calendar validation; qualifiers and packed Haza dates are not dates. */
export function dateBounds(raw: string | null | undefined): Bounds | null {
  if (!raw) return null;
  let s = raw.trim();
  const legacy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
  if (legacy) s = `${legacy[3]}-${legacy[2]}-${legacy[1]}`;
  const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(s);
  if (!parts) return null;
  const y = Number(parts[1]),
    m = parts[2] ? Number(parts[2]) : null,
    d = parts[3] ? Number(parts[3]) : null;
  if (y < 1 || (m !== null && (m < 1 || m > 12))) return null;
  const low = utc(y, m ?? 1, d ?? 1);
  if (
    d !== null &&
    (d < 1 || low.getUTCDate() !== d || low.getUTCMonth() !== m! - 1)
  )
    return null;
  const high =
    d !== null ? low : m !== null ? utc(y, m + 1, 0) : utc(y, 12, 31);
  return { low, high };
}
function years(a: Date, b: Date) {
  return (
    b.getUTCFullYear() -
    a.getUTCFullYear() -
    (b.getUTCMonth() < a.getUTCMonth() ||
    (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate())
      ? 1
      : 0)
  );
}
export function ageBounds(
  start: string | null,
  end: string | null,
): [number, number] | null {
  const a = dateBounds(start),
    b = dateBounds(end);
  if (!a || !b || b.high < a.low) return null;
  return [Math.max(0, years(a.high, b.low)), years(a.low, b.high)];
}
function ageLabel(v: [number, number] | null) {
  return v ? (v[0] === v[1] ? String(v[0]) : `${v[0]}–${v[1]}`) : null;
}
function year(raw: string | null) {
  return dateBounds(raw)?.low.getUTCFullYear();
}
function folded(s: string) {
  return s.trim().normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ");
}
export function visiblePayload(payload: TreePayload): TreePayload {
  const persons = [
    ...new Map(
      payload.persons.filter((p) => !p.hidden).map((p) => [p.id, p]),
    ).values(),
  ];
  const ids = new Set(persons.map((p) => p.id));
  const relations = new Map<string, TreeRelation>();
  for (const r of payload.relations) {
    if (!ids.has(r[0]) || !ids.has(r[1]) || r[0] === r[1]) continue;
    const key =
      r[2] === 3 ? `${r[0]}:${r[1]}:3` : `${relationKey(r[0], r[1])}:${r[2]}`;
    if (!relations.has(key)) relations.set(key, r);
  }
  return { persons, relations: [...relations.values()] };
}
export function selectScope(payload: TreePayload, scope: Scope): Set<string> {
  let selected = new Set(payload.persons.map((p) => p.id));
  if (scope.direction !== "all") {
    if (!scope.personId || !selected.has(scope.personId))
      throw new Error("invalid_scope");
    const adjacency = new Map<string, string[]>();
    for (const r of payload.relations)
      if (r[2] === 3) {
        const [a, b] =
          scope.direction === "ancestors" ? [r[0], r[1]] : [r[1], r[0]];
        adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
      }
    const queue: [string, number][] = [[scope.personId, 0]],
      seen = new Set([scope.personId]);
    selected = new Set();
    for (let i = 0; i < queue.length; i++) {
      const [id, depth] = queue[i];
      if (scope.generation === undefined || scope.generation === depth)
        selected.add(id);
      if (scope.generation !== undefined && depth >= scope.generation) continue;
      for (const next of adjacency.get(id) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          queue.push([next, depth + 1]);
        }
    }
  }
  if (scope.from !== undefined || scope.to !== undefined) {
    for (const p of payload.persons) {
      const y = year(p.birth);
      if (y === undefined || y < (scope.from ?? 1) || y > (scope.to ?? 9999))
        selected.delete(p.id);
    }
  }
  return selected;
}
type Row = {
  key: string | null;
  ids: string[];
  record: string;
  reason?: string;
};
function metric(id: string, topic: Topic, rows: Row[]): Metric {
  const buckets = new Map<
    string,
    { key: string; value: number; ids: Set<string>; records: Set<string> }
  >();
  const reasons: Record<string, number> = {};
  let missing = 0,
    excluded = 0;
  for (const row of rows) {
    if (row.key === null) {
      if (row.reason === "invalid_date") excluded++;
      else missing++;
      const reason = row.reason ?? "not_recorded";
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      continue;
    }
    const b = buckets.get(row.key) ?? {
      key: row.key,
      value: 0,
      ids: new Set(),
      records: new Set(),
    };
    if (!b.records.has(row.record)) {
      b.value++;
      b.records.add(row.record);
    }
    row.ids.forEach((id) => b.ids.add(id));
    buckets.set(row.key, b);
  }
  return {
    id,
    topic,
    method: metricMethod(id, false),
    denominator: rows.length,
    included: rows.length - missing - excluded,
    missing,
    excluded,
    reasons,
    buckets: [...buckets.values()]
      .sort(
        (a, b) =>
          b.value - a.value ||
          a.key.localeCompare(b.key, "en", { numeric: true }),
      )
      .map((b) => ({
        key: b.key,
        value: b.value,
        personIds: [...b.ids].sort(),
        recordIds: [...b.records].sort(),
      })),
  };
}
export function computeReport(
  input: TreePayload,
  events: DivorceEvent[],
  scope: Scope,
  asOf: string,
): Report {
  const payload = visiblePayload(input),
    selected = selectScope(payload, scope);
  const all = new Map(payload.persons.map((p) => [p.id, p]));
  const people = payload.persons.filter(
    (p) => selected.has(p.id) && !p.isPlaceholder,
  );
  const ids = new Set(people.map((p) => p.id));
  // Cohort metrics count a union once when either participant belongs to the cohort.
  const partners = payload.relations.filter(
    (r) =>
      r[2] === 1 &&
      (ids.has(r[0]) || ids.has(r[1])) &&
      !all.get(r[0])!.isPlaceholder &&
      !all.get(r[1])!.isPlaceholder,
  );
  const children = new Map<string, Set<string>>();
  for (const r of payload.relations)
    if (
      r[2] === 3 &&
      !all.get(r[0])!.isPlaceholder &&
      !all.get(r[1])!.isPlaceholder
    ) {
      if (!children.has(r[1])) children.set(r[1], new Set());
      children.get(r[1])!.add(r[0]);
    }
  const metrics: Metric[] = [];
  const perPerson = (
    id: string,
    topic: Topic,
    fn: (p: TreePerson) => string | null,
    date = false,
  ) =>
    metrics.push(
      metric(
        id,
        topic,
        people.map((p) => ({
          key: fn(p),
          ids: [p.id],
          record: p.id,
          reason: date && p.birth ? "invalid_date" : undefined,
        })),
      ),
    );
  perPerson("gender", "overview", (p) => p.gender);
  perPerson("status", "overview", (p) =>
    p.alive === true ? "living" : p.alive === false ? "deceased" : "unknown",
  );
  perPerson("surname", "overview", (p) => folded(p.surname) || null);
  perPerson("firstName", "overview", (p) => folded(p.firstName) || null);
  perPerson("completeness", "overview", (p) =>
    String(
      [
        dateBounds(p.birth),
        p.birthPlace,
        dateBounds(p.death),
        p.deathPlace,
      ].filter(Boolean).length,
    ),
  );
  const perUnion = (
    id: string,
    topic: Topic,
    fn: (r: TreeRelation) => string | null,
  ) =>
    metrics.push(
      metric(
        id,
        topic,
        partners.map((r) => ({
          key: fn(r),
          ids: [r[0], r[1]],
          record: relationKey(r[0], r[1]),
        })),
      ),
    );
  perUnion("partnership", "relationships", (r) => r[7] ?? "unknown");
  // Connected components of the induced cohort graph, iterative and linear.
  const links = new Map<string, string[]>();
  for (const r of payload.relations)
    if (ids.has(r[0]) && ids.has(r[1])) {
      links.set(r[0], [...(links.get(r[0]) ?? []), r[1]]);
      links.set(r[1], [...(links.get(r[1]) ?? []), r[0]]);
    }
  const visited = new Set<string>(),
    groups: Row[] = [];
  for (const id of ids)
    if (!visited.has(id)) {
      const group = [id];
      visited.add(id);
      for (let i = 0; i < group.length; i++)
        for (const n of links.get(group[i]) ?? [])
          if (!visited.has(n)) {
            visited.add(n);
            group.push(n);
          }
      groups.push({ key: String(group.length), ids: group, record: id });
    }
  metrics.push(metric("groups", "relationships", groups));
  if (scope.personId && all.has(scope.personId))
    for (const direction of ["ancestors", "descendants"] as const) {
      const lineage = selectScope(payload, {
        direction,
        personId: scope.personId,
      });
      lineage.delete(scope.personId);
      metrics.push(
        metric(
          direction,
          "relationships",
          [...lineage]
            .filter((id) => !all.get(id)!.isPlaceholder)
            .map((id) => ({ key: direction, ids: [id], record: id })),
        ),
      );
    }
  perPerson("birthPlace", "places", (p) =>
    p.birthPlace ? folded(p.birthPlace) : null,
  );
  perPerson("deathPlace", "places", (p) =>
    p.deathPlace ? folded(p.deathPlace) : null,
  );
  perPerson("placeChange", "places", (p) =>
    p.birthPlace && p.deathPlace
      ? folded(p.birthPlace) === folded(p.deathPlace)
        ? "same"
        : "different"
      : null,
  );
  metrics.push(
    metric(
      "lifespan",
      "ages",
      people.map((p) => ({
        key: p.alive === true ? null : ageLabel(ageBounds(p.birth, p.death)),
        ids: [p.id],
        record: p.id,
        reason: !p.birth || !p.death ? "not_recorded" : "invalid_date",
      })),
    ),
  );
  metrics.push(
    metric(
      "currentAge",
      "ages",
      people
        .filter((p) => p.alive === true)
        .map((p) => ({
          key: ageLabel(ageBounds(p.birth, asOf)),
          ids: [p.id],
          record: p.id,
          reason: p.birth ? "invalid_date" : "not_recorded",
        })),
    ),
  );
  const lived = people
    .map((p) => ({
      p,
      age: p.alive === true ? null : ageBounds(p.birth, p.death),
    }))
    .filter((v): v is { p: TreePerson; age: [number, number] } => !!v.age)
    .sort((a, b) => b.age[0] - a.age[0] || a.p.id.localeCompare(b.p.id));
  metrics.push(
    metric(
      "longest",
      "ages",
      lived.slice(0, 10).map(({ p, age }) => ({
        key: `${p.name} · ${ageLabel(age)}`,
        ids: [p.id],
        record: p.id,
      })),
    ),
  );
  perPerson(
    "birthDecade",
    "births",
    (p) => {
      const y = year(p.birth);
      return y === undefined ? null : String(Math.floor(y / 10) * 10);
    },
    true,
  );
  perPerson("birthMonth", "births", (p) => {
    const b = dateBounds(p.birth);
    return b && b.low.getUTCMonth() === b.high.getUTCMonth()
      ? String(b.low.getUTCMonth() + 1)
      : null;
  });
  perUnion("unions", "marriages", (r) => r[7] ?? "unknown");
  const marriages = partners.filter(
    (r) => r[7] === "married" || r[7] === "church_married",
  );
  metrics.push(
    metric(
      "marriageDecade",
      "marriages",
      marriages.map((r) => ({
        key:
          year(r[3]) === undefined
            ? null
            : String(Math.floor(year(r[3])! / 10) * 10),
        ids: [r[0], r[1]],
        record: relationKey(r[0], r[1]),
      })),
    ),
  );
  metrics.push(
    metric(
      "marriageAge",
      "marriages",
      marriages.flatMap((r) =>
        [r[0], r[1]]
          .filter((id) => ids.has(id))
          .map((id) => ({
            key: ageLabel(ageBounds(all.get(id)!.birth, r[3])),
            ids: [id],
            record: `${relationKey(r[0], r[1])}:${id}`,
          })),
      ),
    ),
  );
  const counts = new Map<string, number>();
  partners.forEach((r) =>
    [r[0], r[1]].forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1)),
  );
  perPerson("unionCount", "marriages", (p) => String(counts.get(p.id) ?? 0));
  perPerson("childCount", "children", (p) =>
    String(children.get(p.id)?.size ?? 0),
  );
  metrics.push(
    metric(
      "firstChildAge",
      "children",
      people
        .filter((p) => children.has(p.id))
        .map((p) => {
          const kids = [...children.get(p.id)!].map((id) => all.get(id)!);
          const dates = kids.map((k) => ({ k, b: dateBounds(k.birth) }));
          // Cannot establish the first recorded child when any child's birth is unknown.
          if (dates.some((d) => !d.b))
            return { key: null, ids: [p.id], record: p.id };
          const earliest = dates.sort(
            (a, b) => a.b!.low.getTime() - b.b!.low.getTime(),
          )[0];
          if (dates.slice(1).some((d) => d.b!.low < earliest.b!.high))
            return {
              key: null,
              ids: [p.id],
              record: p.id,
              reason: "ambiguous_order",
            };
          return {
            key: ageLabel(ageBounds(p.birth, earliest.k.birth)),
            ids: [p.id, earliest.k.id],
            record: p.id,
          };
        }),
    ),
  );
  const ended = partners.filter((r) => r[5] != null);
  metrics.push(
    metric(
      "endings",
      "endings",
      partners.map((r) => ({
        key: r[5] == null ? "no_end" : "ended",
        ids: [r[0], r[1]],
        record: relationKey(r[0], r[1]),
      })),
    ),
  );
  metrics.push(
    metric(
      "endDecade",
      "endings",
      ended.map((r) => ({
        key:
          year(r[5]) === undefined
            ? null
            : String(Math.floor(year(r[5])! / 10) * 10),
        ids: [r[0], r[1]],
        record: relationKey(r[0], r[1]),
      })),
    ),
  );
  metrics.push(
    metric(
      "duration",
      "endings",
      ended.map((r) => ({
        key: ageLabel(ageBounds(r[3], r[5])),
        ids: [r[0], r[1]],
        record: relationKey(r[0], r[1]),
      })),
    ),
  );
  const pairMap = new Map(partners.map((r) => [relationKey(r[0], r[1]), r]));
  const uniqueEvents = new Map<string, DivorceEvent>();
  for (const e of events) {
    if (
      e.personId &&
      (!all.has(e.personId) || all.get(e.personId)!.isPlaceholder)
    )
      continue;
    if (
      e.relationKey
        ? !pairMap.has(e.relationKey)
        : !e.personId || !ids.has(e.personId)
    )
      continue;
    const key = e.relationKey ?? e.id;
    const existing = uniqueEvents.get(key);
    if (!existing) uniqueEvents.set(key, { ...e });
    else if (existing.date !== e.date) existing.date = null; // A disputed date cannot support a decade claim.
  }
  const divorceRows = [...uniqueEvents].map(([record, e]) => ({
    key: "divorce",
    ids: e.relationKey
      ? (pairMap.get(e.relationKey)!.slice(0, 2) as string[])
      : [e.personId!],
    record,
  }));
  metrics.push(metric("divorces", "endings", divorceRows));
  metrics.push(
    metric(
      "divorceDecade",
      "endings",
      [...uniqueEvents].map(([record, e]) => ({
        key:
          year(e.date) === undefined
            ? null
            : String(Math.floor(year(e.date)! / 10) * 10),
        ids: e.relationKey
          ? (pairMap.get(e.relationKey)!.slice(0, 2) as string[])
          : [e.personId!],
        record,
      })),
    ),
  );
  return {
    metrics,
    people: people.length,
    placeholders: payload.persons.filter(
      (p) => selected.has(p.id) && p.isPlaceholder,
    ).length,
    ids: [...ids],
  };
}
export function computeSnapshot(
  payload: TreePayload,
  events: DivorceEvent[],
  query: InsightsQuery,
  asOf = new Date().toISOString().slice(0, 10),
): Snapshot {
  const primary = computeReport(payload, events, query.scope, asOf);
  const comparison = query.compare
    ? computeReport(payload, events, query.compare, asOf)
    : undefined;
  const other = new Set(comparison?.ids);
  return {
    primary,
    comparison,
    overlap: primary.ids.filter((id) => other.has(id)).length,
    asOf,
  };
}
