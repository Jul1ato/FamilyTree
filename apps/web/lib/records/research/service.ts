import "server-only";
import { isRecordsConflict } from "../conflict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePerson } from "@/lib/tree/types";
import { serviceSupabase } from "@/lib/supabase/service";
import { openarchProvider } from "../providers/openarch";
import { extractionToPlan, conflictsAgainst } from "../to-plan";
import { evidenceFrom, retrieveCandidates } from "./evidence";
import type {
  Investigation,
  SearchHit,
  Evidence,
  ResearchState,
} from "./contracts";
import { readTranscription } from "./transcriptions";
import { normalizeExtractedRecord } from "../extraction";
import { ResearchError } from "./access";

export async function hydrateEvidence(
  hit: SearchHit,
  persons: TreePerson[],
): Promise<Evidence> {
  const id = randomUUID();
  if (hit.origin === "external_tree") return evidenceFrom(id, hit, null);
  if (hit.origin === "transcription") {
    const page = await readTranscription(hit.externalId);
    const record = normalizeExtractedRecord({
      recordType: "other",
      archiveOrSource: page.source_archive.name,
      registrationNumber: [
        page.archive_number?.nr,
        page.inventory_number?.nr,
        String(page.page),
      ]
        .filter(Boolean)
        .join(" / "),
      transcript: page.transcript,
      confidenceNote: page.project
        ? `Transcription project: ${page.project}`
        : "Provider transcription; check against the original",
      persons: [],
      relationships: [],
    });
    const plan = extractionToPlan({
      record,
      provenance: {
        kind: "provider",
        provider: "openarch",
        url: page.uri,
        externalId: page.id,
      },
      persons: [],
      archiveScan: page.source_url
        ? { thumbUrl: page.thumb_url, viewerUrl: page.source_url }
        : null,
    });
    const evidence = evidenceFrom(id, hit, plan);
    evidence.claims = page.transcript
      .split(/\n+/)
      .filter(Boolean)
      .map((text, index) => ({
        id: `${id}:line:${index + 1}`,
        ref: "page",
        field: `line ${index + 1}`,
        original: text,
        uncertainty: "Provider transcription; check original",
      }));
    return evidence;
  }
  const hydrated =
    hit.indexedAt && hit.record
      ? { record: hit.record, archiveScan: null }
      : await openarchProvider.hydrate?.(hit);
  if (!hydrated) throw new ResearchError("record_unavailable", 503);
  const plan = extractionToPlan({
    record: hydrated.record,
    provenance: {
      kind: "provider",
      provider: hit.provider,
      url: hit.url,
      externalId: hit.externalId,
    },
    persons,
    archiveScan: hydrated.archiveScan,
  });
  // Broader retrieval preserves contradictory dates and historical spelling alternatives.
  for (const item of plan.persons) {
    const mention = hydrated.record.persons.find((p) => p.ref === item.ref)!;
    const broader = retrieveCandidates(mention, persons);
    for (const { person } of broader) {
      if (item.candidates.some((c) => c.personId === person.id)) continue;
      const isolated = extractionToPlan({
        record: { ...hydrated.record, persons: [mention], relationships: [] },
        provenance: plan.provenance,
        persons: [person],
      }).persons[0];
      const candidate = isolated?.candidates[0];
      if (candidate) item.candidates.push(candidate);
      else
        item.candidates.push({
          personId: person.id,
          name: person.name,
          birth: person.birth,
          death: person.death,
          birthPlace: person.birthPlace,
          score: 0,
          reasons: [],
          conflicts: conflictsAgainst(item.fieldUpdates, person),
          snapshot: {
            name: person.name,
            firstName: person.firstName,
            middleName: person.middleName,
            surname: person.surname,
            nickname: person.nickname,
            gender: person.gender,
            birthPlace: person.birthPlace || "",
            deathPlace: person.deathPlace || "",
            alive: person.alive,
            isPlaceholder: person.isPlaceholder,
            updatedAt: person.updatedAt,
          },
        });
    }
    item.suggestion = { kind: "unresolved" };
    item.unambiguous = false;
  }
  return evidenceFrom(
    id,
    {
      ...hit,
      title: hit.title === hit.externalId ? plan.source.title : hit.title,
      archive: plan.record.archiveOrSource || hit.archive,
      dateRaw: hit.dateRaw || plan.record.recordDateRaw,
      place: hit.place || plan.record.placeText,
    },
    plan,
  );
}
export async function evidenceFor(
  db: SupabaseClient,
  investigationId: string,
): Promise<Evidence[]> {
  const evidence: Evidence[] = [];
  // Supabase caps a response; paginate rather than silently dropping newer versions.
  for (let start = 0; start < 10000; start += 100) {
    const { data, error } = await db
      .from("research_evidence")
      .select("id,data,superseded")
      .eq("investigation_id", investigationId)
      .order("created_at")
      .order("id")
      .range(start, start + 99);
    if (error) throw new ResearchError("evidence_unavailable", 503);
    evidence.push(
      ...(data ?? []).map(
        (row) =>
          ({ ...row.data, superseded: row.superseded === true }) as Evidence,
      ),
    );
    if ((data?.length ?? 0) < 100) return evidence;
  }
  throw new ResearchError("investigation_too_large_export_and_split", 409);
}
export async function checkpoint(
  i: Investigation & { context_ids?: string[] },
  state: ResearchState,
  kind: string,
  data: unknown,
  options?: {
    evidence?: Evidence;
    actorId?: string;
    jobId?: string;
    token?: string;
    status?: string;
  },
) {
  const ids = new Set(i.context_ids ?? []);
  options?.evidence?.plan?.persons.forEach((p) =>
    p.candidates.forEach((c) => ids.add(c.personId)),
  );
  const { data: saved, error } = await serviceSupabase().rpc(
    "research_checkpoint",
    {
      p_id: i.id,
      p_revision: i.revision,
      p_state: state,
      p_context: [...ids],
      p_step: { key: randomUUID(), kind, data, actor: options?.actorId },
      p_evidence: options?.evidence ?? null,
      p_job: options?.jobId ?? null,
      p_token: options?.token ?? null,
      p_status: options?.status ?? "idle",
    },
  );
  if (error)
    throw new ResearchError(
      isRecordsConflict(error) ? "stale_investigation" : "checkpoint_failed",
      isRecordsConflict(error) ? 409 : 503,
    );
  return saved as Investigation;
}

/** Earlier readings remain in the audit/export; only the latest version drives research. */
export function latestEvidence(rows: Evidence[]): Evidence[] {
  const bySource = new Map<string, Evidence>();
  for (const e of rows)
    if (
      !bySource.has(e.hit.key) ||
      bySource.get(e.hit.key)!.version < e.version
    )
      bySource.set(e.hit.key, e);
  return [...bySource.values()];
}
