import "server-only";
import { insightStage } from "./telemetry";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ensureFreshSession } from "@/lib/supabase/ensure-session";
import { fetchRawPayload } from "@/lib/tree/fetch";
import type { TreePayload } from "@/lib/tree/types";
import { visiblePayload, computeSnapshot } from "./engine";
import {
  querySchema,
  publicMetric,
  relationKey,
  type DivorceEvent,
  type InsightsQuery,
  type Snapshot,
} from "./types";
export class InsightsError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
export async function insightsAccess(treeId: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      treeId,
    )
  )
    throw new InsightsError(400, "bad_tree");
  const db = (await createSupabaseServerClient()) as unknown as SupabaseClient;
  await ensureFreshSession(db);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) throw new InsightsError(401, "unauthorized");
  const { data, error } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new InsightsError(500, "query_failed", error.code);
  if (!data) throw new InsightsError(403, "forbidden");
  return { db, userId: user.id };
}
type EventRow = {
  id: string;
  person_id: string | null;
  relation_id: string | null;
  event_date: string | null;
};
async function readDivorceEvents(db: SupabaseClient, treeId: string) {
  const events: EventRow[] = [];
  // Independent of the tree payload, so both reads can run concurrently.
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db
      .from("life_events")
      .select("id,person_id,relation_id,event_date")
      .eq("tree_id", treeId)
      .eq("kind", "divorce")
      .order("id")
      .range(offset, offset + 999);
    if (error) throw new InsightsError(500, "query_failed", error.code);
    events.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return events;
}
export async function loadDivorces(
  db: SupabaseClient,
  treeId: string,
  input: TreePayload,
  rows?: EventRow[],
): Promise<DivorceEvent[]> {
  const payload = visiblePayload(input),
    ids = new Set(payload.persons.map((p) => p.id));
  const visiblePairs = new Set(
    payload.relations
      .filter((r) => r[2] === 1)
      .map((r) => relationKey(r[0], r[1])),
  );
  const events = (rows ?? (await readDivorceEvents(db, treeId))).filter(
    (e) => (!e.person_id || ids.has(e.person_id)) && (e.person_id || e.relation_id),
  );
  const referencedIds = [
    ...new Set(events.flatMap((e) => (e.relation_id ? [e.relation_id] : []))),
  ];
  const relationIds = new Map<string, string>();
  // 100 UUIDs keeps URLs bounded and stays below the API's row cap.
  for (let offset = 0; offset < referencedIds.length; offset += 100) {
    const { data, error } = await db
      .from("relations")
      .select("id,person1_id,person2_id")
      .eq("tree_id", treeId)
      .eq("kind", "partner")
      .in("id", referencedIds.slice(offset, offset + 100));
    if (error) throw new InsightsError(500, "query_failed", error.code);
    for (const r of data ?? []) {
      const key = relationKey(r.person1_id, r.person2_id);
      if (
        ids.has(r.person1_id) &&
        ids.has(r.person2_id) &&
        visiblePairs.has(key)
      ) {
        relationIds.set(r.id, key);
      }
    }
  }
  return events
    .filter((e) => !e.relation_id || relationIds.has(e.relation_id))
    .map((e) => ({
      id: e.id,
      personId: e.person_id,
      relationKey: e.relation_id ? relationIds.get(e.relation_id)! : null,
      date: e.event_date,
    }));
}
export function parseQuery(url: URL): InsightsQuery {
  try {
    return querySchema.parse(JSON.parse(url.searchParams.get("q") ?? "{}"));
  } catch {
    throw new InsightsError(400, "invalid_query");
  }
}
export async function loadInsights(treeId: string, query: InsightsQuery) {
  const access = await insightStage("authorization", () =>
    insightsAccess(treeId),
  );
  const [rawPayload, eventRows] = await Promise.all([
    insightStage("payload", () => fetchRawPayload(access.db, treeId, false)),
    insightStage("events", () => readDivorceEvents(access.db, treeId)),
  ]);
  const payload = visiblePayload(rawPayload);
  const events = await insightStage("eventRelations", () =>
    loadDivorces(access.db, treeId, payload, eventRows),
  );
  let snapshot: Snapshot;
  try {
    snapshot = await insightStage("computation", () =>
      computeSnapshot(payload, events, query),
    );
  } catch {
    throw new InsightsError(400, "invalid_scope");
  }
  return { ...access, payload, events, snapshot };
}
export function publicSnapshot(s: Snapshot) {
  const report = (r: Snapshot["primary"]) => ({
    people: r.people,
    placeholders: r.placeholders,
    metrics: r.metrics.map(publicMetric),
  });
  return {
    primary: report(s.primary),
    comparison: s.comparison ? report(s.comparison) : undefined,
    overlap: s.overlap,
    asOf: s.asOf,
  };
}
export function errorResponse(error: unknown) {
  return Response.json(
    {
      ok: false,
      error: error instanceof InsightsError ? error.message : "query_failed",
    },
    {
      status: error instanceof InsightsError ? error.status : 500,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
export function evidence(
  snapshot: Snapshot,
  payload: TreePayload,
  metricId: string,
  bucket: string | null,
  comparison: boolean,
  page: number,
) {
  const m = (comparison ? snapshot.comparison : snapshot.primary)?.metrics.find(
    (m) => m.id === metricId,
  );
  if (!m) throw new InsightsError(404, "metric_not_found");
  const buckets = m.buckets.filter((b) => bucket === null || b.key === bucket);
  if (bucket !== null && !buckets.length)
    throw new InsightsError(404, "bucket_not_found");
  const ids = [...new Set(buckets.flatMap((b) => b.personIds))].sort();
  const records = [...new Set(buckets.flatMap((b) => b.recordIds))];
  const people = new Map(payload.persons.map((p) => [p.id, p]));
  return {
    metricId,
    totalPeople: ids.length,
    totalRecords: records.length,
    page,
    pageSize: 25,
    people: ids.slice(page * 25, page * 25 + 25).map((id) => ({
      id,
      name: people.get(id)?.name ?? "",
      birth: people.get(id)?.birth,
      death: people.get(id)?.death,
    })),
  };
}
