import { cookies } from "next/headers";
import { RunBudget, ScopeOverride } from "@/lib/records/research/scope";
import { personResearchScope } from "@/lib/records/research/scope-server";
import { researchV2Enabled } from "@/lib/records/research/runtime";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  researchAccess,
  readInvestigation,
  contextFor,
  readBody,
  ResearchError,
  errorResponse,
} from "@/lib/records/research/access";
import { ApprovalInput } from "@/lib/records/research/approval";
import { readResearchSettings } from "@/lib/records/research/settings";
import { browseTranscriptions } from "@/lib/records/research/transcriptions";
import { readResearchIndex } from "@/lib/records/research/index";
import { COLLECTIONS } from "@/lib/records/research/catalog";
import {
  SearchQuery,
  emptyState,
  type Investigation,
  type Evidence,
} from "@/lib/records/research/contracts";
import {
  researchEnabled,
  queueConfigured,
  dispatchJob,
} from "@/lib/records/research/runtime";
import {
  parseRecordUri,
  externalIdOf,
} from "@/lib/records/providers/openarch-client";
import { searchArchive } from "@/lib/records/research/search";
import { rememberSearch } from "@/lib/records/research/search-memory";
import {
  checkpoint,
  evidenceFor,
  hydrateEvidence,
} from "@/lib/records/research/service";
import { serviceSupabase } from "@/lib/supabase/service";
import {
  aiEnrichRateLimit,
  personUpdateRateLimit,
  treePayloadRateLimit,
} from "@/lib/ratelimit";
import { researchChecks, evidenceFrom } from "@/lib/records/research/evidence";
import { normalizeExtractedRecord } from "@/lib/records/extraction";
import { extractionToPlan } from "@/lib/records/to-plan";

export const maxDuration = 60;
export async function GET(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params,
      { db, user } = await researchAccess(treeId);
    if (!researchEnabled()) return Response.json({ ok: true, enabled: false });
    if (!(await treePayloadRateLimit.limit(`records:${user.id}`)).success)
      throw new ResearchError("rate_limited", 429);
    const url = new URL(req.url),
      id = url.searchParams.get("id");
    if (url.searchParams.has("browse")) {
      const settings = await readResearchSettings(db, treeId);
      if (!settings.enabledProviders.includes("openarch"))
        throw new ResearchError("provider_disabled");
      return Response.json({
        ok: true,
        browse: await browseTranscriptions(
          (url.searchParams.get("archive") ?? "").slice(0, 50),
          (url.searchParams.get("archiveNumber") ?? "").slice(0, 80),
        ),
      });
    }
    if (!id) {
      return Response.json({
        ok: true,
        collections: COLLECTIONS,
        ...(await readResearchIndex(
          db,
          treeId,
          url.searchParams.get("people"),
        )),
      });
    }
    const i = await readInvestigation(db, treeId, id);
    const [evidence, drafts, jobs, steps, watches] = await Promise.all([
      evidenceFor(db, id),
      db.from("research_review_drafts").select("*").eq("investigation_id", id),
      db
        .from("research_jobs")
        .select("*")
        .eq("investigation_id", id)
        .order("created_at", { ascending: false })
        .limit(5),
      db
        .from("research_steps")
        .select("id,kind,data,created_at")
        .eq("investigation_id", id)
        .order("created_at", { ascending: false })
        .limit(40),
      db
        .from("research_watches")
        .select("enabled,next_run_at")
        .eq("investigation_id", id)
        .maybeSingle(),
    ]);
    if ([drafts, jobs, steps, watches].some((r) => r.error))
      throw new ResearchError("research_unavailable", 503);
    // Plans that now refer to edited tree people are explicitly stale on every read.
    const context = await contextFor(db, treeId),
      people = new Map(context.persons.map((p) => [p.id, p]));
    const currentDrafts = (drafts.data ?? []).map((d) => ({
      ...d,
      status:
        d.status === "review" &&
        (
          d.plan.persons as Array<{
            candidates: Array<{
              personId: string;
              snapshot: { updatedAt: string };
            }>;
          }>
        ).some((p) =>
          p.candidates.some(
            (c) => people.get(c.personId)?.updatedAt !== c.snapshot.updatedAt,
          ),
        )
          ? "stale"
          : d.status,
    }));
    return Response.json({
      ok: true,
      investigation: i,
      evidence,
      drafts: currentDrafts,
      v2: researchV2Enabled(),
      scope:
        researchV2Enabled() && i.person_id && people.has(i.person_id)
          ? await personResearchScope(
              db,
              people.get(i.person_id)!,
              i.title,
              context.settings.enabledProviders,
            )
          : null,
      jobs: await Promise.all(
        (jobs.data ?? []).map(async (job) => {
          if (job.accounting_version !== 2) return job;
          const { data, error } = await serviceSupabase()
            .from("research_attempts")
            .select("provider,cost_nanos,reserved_nanos,outcome")
            .eq("job_id", job.id);
          if (error) throw new ResearchError("accounting_unavailable", 503);
          return {
            ...job,
            providerUsage: ["openai", "anthropic"].map((provider) => ({
              provider,
              cost_nanos: (data ?? [])
                .filter((a) => a.provider === provider)
                .reduce((sum, a) => sum + (a.cost_nanos ?? 0), 0),
            })),
          };
        }),
      ),
      steps: steps.data,
      watch: watches.data,
      timeline: evidence.map((e) => ({
        id: e.id,
        date: e.hit.dateRaw,
        place: e.hit.place,
        title: e.hit.title,
      })),
      checks: context.persons.length
        ? researchChecks(
            context.persons.filter((p) => p.id === i.person_id),
            context.relations,
          )
        : [],
    });
  } catch (error) {
    return errorResponse(error);
  }
}
const Command = z.object({
  budgetCents: RunBudget.optional(),
  geographicOverride: ScopeOverride.optional(),
  previousJobId: z.string().uuid().optional(),
  action: z.enum([
    "create",
    "search",
    "hydrate",
    "message",
    "note",
    "run",
    "cancel",
    "watch",
    "draft",
    "defer",
    "import",
    "correct",
    "refresh",
  ]),
  id: z.string().uuid().optional(),
  requestId: z.string().uuid().optional(),
  revision: z.number().int().positive().optional(),
  hintId: z.string().uuid().optional(),
  evidenceId: z.string().uuid().optional(),
  transcript: z.string().max(40000).optional(),
  corrections: z
    .array(
      z.object({
        ref: z.string().max(100),
        field: z.enum([
          "name",
          "firstName",
          "surname",
          "birthDateRaw",
          "deathDateRaw",
          "birthPlace",
          "deathPlace",
          "occupation",
          "residence",
          "ageAtRecord",
        ]),
        value: z.string().max(200),
      }),
    )
    .max(100)
    .optional(),
  personId: z.string().uuid().nullable().optional(),
  text: z.string().max(10000).optional(),
  query: SearchQuery.optional(),
  hitKey: z.string().max(400).optional(),
  tier: z.enum(["standard", "deep"]).optional(),
  draftVersion: z.number().int().positive().optional(),
  enabled: z.boolean().optional(),
  draftId: z.string().uuid().optional(),
  selections: z.unknown().optional(),
  plan: z.unknown().optional(),
});
export async function POST(
  req: Request,
  { params }: { params: Promise<{ treeId: string }> },
) {
  try {
    const { treeId } = await params,
      { db, user } = await researchAccess(treeId);
    if (!researchEnabled()) throw new ResearchError("research_disabled", 503);
    const parsed = Command.safeParse(await readBody(req));
    if (!parsed.success) throw new ResearchError("invalid_request");
    const c = parsed.data,
      svc = serviceSupabase();
    // Saving review choices must not consume the three-per-minute model-run bucket.
    if (
      c.action !== "cancel" &&
      !(
        await (
          c.action === "run" ? aiEnrichRateLimit : personUpdateRateLimit
        ).limit(`records:${user.id}`)
      ).success
    )
      throw new ResearchError("rate_limited", 429);
    if (c.action === "create") {
      if (!c.text?.trim() || c.text.length > 300 || !c.requestId)
        throw new ResearchError("question_required");
      const context = await contextFor(db, treeId);
      let targetId = c.personId;
      if (c.hintId) {
        const { data: hint } = await db
          .from("record_hints")
          .select("person_id,status")
          .eq("id", c.hintId)
          .eq("tree_id", treeId)
          .maybeSingle();
        if (!hint || hint.status !== "new")
          throw new ResearchError("hint_unavailable", 409);
        targetId = hint.person_id;
      }
      const focus = targetId
        ? context.persons.find((p) => p.id === targetId)
        : null;
      if (targetId && !focus)
        throw new ResearchError("deceased_person_required");
      const ids = focus
        ? [
            ...new Set([
              focus.id,
              ...context.relations
                .filter((r) => r[0] === focus.id || r[1] === focus.id)
                .flatMap((r) => [r[0], r[1]]),
            ]),
          ].slice(0, 40)
        : [];
      const state = emptyState();
      state.messages.push({ role: "user", text: c.text });
      const row = {
        id: c.requestId,
        tree_id: treeId,
        created_by: user.id,
        person_id: targetId ?? null,
        title: c.text.trim(),
        context_ids: ids,
        state,
      };
      const { error } = await svc.from("research_investigations").insert(row);
      if (error && error.code !== "23505")
        throw new ResearchError("save_failed", 503);
      const saved = await readInvestigation(db, treeId, c.requestId);
      if (
        saved.title !== row.title ||
        saved.created_by !== user.id ||
        saved.person_id !== row.person_id
      )
        throw new ResearchError("idempotency_conflict", 409);
      return Response.json({ ok: true, investigation: saved });
    }
    if (!c.id) throw new ResearchError("investigation_required");
    const i = (await readInvestigation(db, treeId, c.id)) as Investigation & {
      context_ids: string[];
    };
    if (
      c.action !== "run" &&
      c.action !== "cancel" &&
      c.revision !== i.revision
    )
      throw new ResearchError("stale_investigation", 409);
    const { data: active } = await svc
      .from("research_jobs")
      .select("id")
      .eq("investigation_id", i.id)
      .in("status", ["queued", "running"])
      .maybeSingle();
    if (c.action === "cancel") {
      const { data, error } = await svc.rpc("research_cancel", { p_id: i.id });
      if (error) throw new ResearchError("cancel_failed", 503);
      return Response.json({ ok: true, investigation: data });
    }
    if (active && c.action !== "run")
      throw new ResearchError("research_running_cancel_before_editing", 409);
    if (c.action === "run") {
      if (!i.person_id) throw new ResearchError("deceased_person_required");
      if (!queueConfigured())
        throw new ResearchError("queue_not_configured", 503);
      if (!c.requestId || !c.revision)
        throw new ResearchError("request_id_and_revision_required");
      const jobId = c.requestId;
      const v2 = researchV2Enabled();
      if (!v2 && (c.budgetCents !== undefined || c.geographicOverride))
        throw new ResearchError("research_v2_disabled", 409);
      const base = {
        p_id: i.id,
        p_revision: c.revision,
        p_job: jobId,
        p_user: user.id,
        p_tier: c.tier ?? "standard",
      };
      let extra = {};
      if (v2) {
        const context = await contextFor(db, treeId);
        const target = context.persons.find((p) => p.id === i.person_id);
        if (!target) throw new ResearchError("context_no_longer_visible", 409);
        const { data: profile } = await db
          .from("profiles")
          .select("locale")
          .eq("id", user.id)
          .maybeSingle();
        const cookie = (await cookies()).get("locale")?.value;
        const locale =
          cookie === "en" || cookie === "nl"
            ? cookie
            : profile?.locale === "nl"
              ? "nl"
              : "en";
        const scope = await personResearchScope(
          db,
          target,
          i.title,
          context.settings.enabledProviders,
          c.geographicOverride,
        );
        extra = {
          p_budget: c.budgetCents ?? (c.tier === "deep" ? 300 : 50),
          p_locale: locale,
          p_scope: scope,
          p_previous: c.previousJobId ?? null,
        };
      }
      const { data: saved, error } = await svc.rpc(
        v2 ? "research_start_v2" : "research_start",
        { ...base, ...extra },
      );
      if (error) {
        const known = [
          "tree_daily_budget_reached",
          "global_daily_budget_reached",
          "idempotency_conflict",
        ];
        throw new ResearchError(
          known.find((code) => error.message.includes(code)) ??
            "job_already_running_or_stale",
          409,
        );
      }
      try {
        await dispatchJob(jobId);
      } catch {
        /* Recovery retries the durable outbox row. */
      }
      return Response.json({ ok: true, investigation: saved, jobId });
    }
    if (c.action === "watch") {
      if (c.enabled && !(await readResearchSettings(db, treeId)).hintsEnabled)
        throw new ResearchError("background_disabled");
      if (!i.person_id || !queueConfigured())
        throw new ResearchError("queue_and_deceased_person_required", 503);
      const { error } = await svc.from("research_watches").upsert(
        {
          investigation_id: i.id,
          created_by: user.id,
          enabled: c.enabled === true,
          next_run_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        },
        { onConflict: "investigation_id" },
      );
      if (error) throw new ResearchError("save_failed", 503);
      return Response.json({ ok: true });
    }
    if (c.action === "draft" || c.action === "defer") {
      if (!c.draftId) throw new ResearchError("draft_required");
      const selections =
        c.action === "draft"
          ? ApprovalInput.shape.selections
              .extend({
                source: ApprovalInput.shape.selections.shape.source.nullable(),
              })
              .safeParse(c.selections)
          : null;
      if (c.action === "draft" && (!selections?.success || !c.draftVersion))
        throw new ResearchError("invalid_draft");
      let mutation = svc.from("research_review_drafts").update(
        c.action === "defer"
          ? { status: "deferred" }
          : {
              selections: selections?.success ? selections.data : null,
              version: c.draftVersion! + 1,
            },
      );
      mutation = mutation
        .eq("id", c.draftId)
        .eq("investigation_id", i.id)
        .in("status", ["review", "deferred"]);
      if (c.draftVersion) mutation = mutation.eq("version", c.draftVersion);
      const { data, error } = await mutation.select("version").maybeSingle();
      if (error) throw new ResearchError("save_failed", 503);
      if (!data) throw new ResearchError("stale_review", 409);
      return Response.json({ ok: true, version: data.version });
    }
    const state = structuredClone(i.state);
    let evidence: Evidence | undefined;
    const context = await contextFor(db, treeId);
    if (c.action === "search") {
      if (!c.query) throw new ResearchError("query_required");
      if (state.searches.length >= 100)
        throw new ResearchError(
          "search_history_limit_start_new_investigation",
          409,
        );
      try {
        const page = await searchArchive(
          c.query,
          context.settings.enabledProviders,
        );
        rememberSearch(state, c.query, page);
      } catch {
        state.searches.push({
          query: c.query,
          status: "unavailable",
          count: 0,
          next: null,
          warnings: ["The archive could not be searched. Retry this query."],
        });
      }
    } else if (c.action === "hydrate") {
      const hit = state.hits.find((h) => h.key === c.hitKey);
      if (!hit) throw new ResearchError("hit_not_found");
      if (!context.settings.enabledProviders.includes(hit.provider))
        throw new ResearchError("provider_disabled");
      const known = await evidenceFor(db, i.id);
      if (known.some((e) => e.hit.key === hit.key))
        return Response.json({ ok: true, investigation: i });
      evidence = await hydrateEvidence(hit, context.persons);
    } else if (c.action === "import") {
      const raw = c.plan as
        | {
            record?: unknown;
            provenance?: {
              kind?: string;
              scanId?: string;
              provider?: string;
              externalId?: string;
              url?: string;
            };
          }
        | undefined;
      if (raw?.provenance?.kind === "provider") {
        if (
          raw.provenance.provider !== "openarch" ||
          !context.settings.enabledProviders.includes("openarch")
        )
          throw new ResearchError("provider_disabled");
        const ref = parseRecordUri(raw.provenance.externalId ?? "");
        if (!ref) throw new ResearchError("invalid_record");
        const externalId = externalIdOf(ref.archiveCode, ref.identifier);
        evidence = await hydrateEvidence(
          {
            key: `openarch:${externalId}`,
            provider: "openarch",
            externalId,
            title: externalId,
            eventType: "",
            dateRaw: "",
            place: "",
            url: `https://www.openarchieven.nl/${externalId}`,
            snippet: "",
            record: null,
            archive: ref.archiveCode,
            origin: "index",
            locator: externalId,
          },
          context.persons,
        );
        if (c.hintId) {
          const { data: hint } = await db
            .from("record_hints")
            .select("external_id,status")
            .eq("tree_id", treeId)
            .eq("id", c.hintId)
            .maybeSingle();
          if (!hint || hint.external_id !== externalId || hint.status !== "new")
            throw new ResearchError("hint_unavailable", 409);
          evidence.hintId = c.hintId;
        }
      } else {
        if (raw?.provenance?.kind !== "scan" || !raw.provenance.scanId)
          throw new ResearchError("scan_required");
        const { data: scan } = await db
          .from("record_scans")
          .select("id,extraction")
          .eq("id", raw.provenance.scanId)
          .eq("tree_id", treeId)
          .maybeSingle();
        if (!scan) throw new ResearchError("scan_not_found", 404);
        const record = normalizeExtractedRecord(scan.extraction?.record);
        if (!record.persons.length) throw new ResearchError("empty_record");
        const plan = extractionToPlan({
          record,
          provenance: { kind: "scan", scanId: scan.id },
          persons: context.persons,
        });
        evidence = evidenceFrom(
          randomUUID(),
          {
            key: `scan:${scan.id}`,
            provider: "openarch",
            externalId: scan.id,
            title: plan.source.title,
            eventType: record.recordType,
            dateRaw: record.recordDateRaw,
            place: record.placeText,
            url: "",
            snippet: record.transcript.slice(0, 300),
            record: null,
            archive: record.archiveOrSource,
            origin: "index",
            locator: scan.id,
          },
          plan,
        );
      }
      if (
        (await evidenceFor(db, i.id)).some(
          (e) => e.hit.key === evidence!.hit.key,
        )
      )
        return Response.json({ ok: true, investigation: i });
    } else if (c.action === "correct" || c.action === "refresh") {
      const versions = await evidenceFor(db, i.id);
      const previous = versions.find((e) => e.id === c.evidenceId);
      if (
        previous &&
        versions.some(
          (e) => e.hit.key === previous.hit.key && e.version > previous.version,
        )
      )
        throw new ResearchError("stale_evidence_version", 409);
      if (!previous?.plan || (c.action === "correct" && !c.text?.trim()))
        throw new ResearchError("correction_reason_required");
      if (previous.superseded && c.action === "refresh") {
        const refreshed = await hydrateEvidence(
          { ...previous.hit, record: null, indexedAt: undefined },
          context.persons,
        );
        evidence = {
          ...refreshed,
          version: previous.version + 1,
          derivedFrom: previous.id,
        };
        state.assessments = state.assessments.filter(
          (a) => a.evidenceId !== previous.id,
        );
        const saved = await checkpoint(
          i,
          state,
          "source_refreshed",
          { evidenceId: previous.id },
          { evidence, actorId: user.id },
        );
        return Response.json({ ok: true, investigation: saved });
      }
      const record = structuredClone(previous.plan.record);
      for (const change of c.corrections ?? []) {
        const person = record.persons.find((p) => p.ref === change.ref);
        if (!person) throw new ResearchError("unknown_mention");
        person[change.field] = change.value;
      }
      if (c.transcript !== undefined) record.transcript = c.transcript;
      record.confidenceNote = [
        record.confidenceNote,
        c.action === "correct" ? `User correction: ${c.text}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const plan = extractionToPlan({
        record,
        persons: context.persons,
        provenance: previous.plan.provenance,
        archiveScan: previous.plan.archiveScan,
      });
      plan.persons.forEach((p) => {
        p.suggestion = { kind: "unresolved" };
        p.unambiguous = false;
      });
      evidence = {
        ...evidenceFrom(randomUUID(), previous.hit, plan),
        version: previous.version + 1,
        derivedFrom: previous.id,
        hintId: previous.hintId,
      };
      state.assessments = state.assessments.filter(
        (a) => a.evidenceId !== previous.id,
      );
      state.translations = state.translations?.filter(
        (a) => a.evidenceId !== previous.id,
      );
    } else if (c.action === "message") {
      if (!c.text?.trim()) throw new ResearchError("message_required");
      state.messages.push({ role: "user", text: c.text });
      state.messages = state.messages.slice(-60);
    } else if (c.action === "note") state.notes = c.text ?? "";
    const saved = await checkpoint(
      i,
      state,
      c.action,
      { query: c.query ?? null, text: c.text ?? null },
      { evidence, actorId: user.id },
    );
    return Response.json({ ok: true, investigation: saved });
  } catch (error) {
    return errorResponse(error);
  }
}
