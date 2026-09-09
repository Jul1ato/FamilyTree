# Records: technical implementation plan

Status: implementation underway, 2026-09-09. The first implementation is on `codex/records-research-workspace`; flagship completion and external validation remain outstanding. See the [implementation ledger and rollout runbook](../runbooks/records-research.md) for what is built, tested, and still required.

Companion: [Product plan and acceptance gates](records-research-workspace.md). That document owns scope, R01–R16, evaluation targets, and operating defaults. This guide explains how to assemble the system without specifying every endpoint payload, database column, or prompt.

## 1. Architecture decision

Build a modular Records subsystem inside the existing TypeScript/Next.js application. Use Supabase/Postgres for durable research data and permissions, existing storage for permitted documents, the existing AI clients behind a model adapter, and QStash delivery for bounded background work. Keep deployment simple initially; separate worker execution from browser requests without splitting the business logic into many services.

The AI researcher is the coordinator. Search, transcription, matching, evidence comparison, and draft preparation are typed capabilities it can invoke. The same capabilities serve buttons, advanced search, imports, and background hints. UI state is backed by saved research state, not an independent conversation transcript.

```mermaid
flowchart TD
  UI[Records workspace and tree entry points] --> API[Authenticated research API]
  API --> STATE[(Research state and evidence in Postgres)]
  API --> JOBS[Durable jobs and delivery]
  JOBS --> ENGINE[AI research coordinator]
  ENGINE --> SEARCH[Search and collection adapters]
  ENGINE --> DOCS[Document reading]
  ENGINE --> MATCH[Identity and family assessment]
  SEARCH --> STATE
  DOCS --> STATE
  MATCH --> STATE
  STATE --> UI
  UI --> APPROVE[Explicit approval]
  APPROVE --> COMMIT[Validated transaction]
  COMMIT --> TREE[Tree, citations, and change history]
```

There is intentionally no direct AI-to-tree write path. An investigation may prepare a complete branch, but the user approves its selected changes.

## 2. Main components

| Component | Responsibility | Main output |
| --- | --- | --- |
| Research coordinator | Understand the goal, select the next useful action, track alternatives, and stop or request a useful clarification. | Saved research steps and structured outcomes. |
| Collection catalog and access | Describe coverage, record classes, supported operations, availability, and access requirements. | Relevant collections and permitted search options. |
| Search gateway | Execute exact/fuzzy/relative/full-text searches, handle pagination, combine results, and report partial failures. | Normalized record hits with provenance and continuation. |
| Document reader | Parse structured archive data directly; read images/text with appropriate models; preserve uncertainty and layout. | Versioned record mentions and evidence fields/passages. |
| Identity and family engine | Retrieve tree candidates, compare evidence, maintain alternatives, and test joint family assignments. | Evidence-backed assessments and unresolved hypotheses. |
| Research memory | Preserve questions, searches, evidence, user corrections, and decisions; invalidate dependent assessments when inputs change. | A resumable, auditable investigation. |
| Draft and approval service | Convert assessed evidence into proposed people, facts, relationships, and citations; validate and commit user selections. | Reviewable changes and one idempotent commit result. |
| Discovery and tree checks | Schedule relevant rescans, find missing evidence and inconsistencies, and prioritize the inbox. | Findings that reuse the same assessment/review path. |
| Workspace and exports | Present searches, documents, timeline/place context, comparisons, branch drafts, notes, and portable results. | One coherent user experience across devices. |
| Evaluation and operations | Compare model/policy versions; observe errors, cost, latency, job recovery, and provider health. | Release decisions and actionable diagnostics. |

Keep orchestration separate from domain logic. A model can ask to search an archive; it cannot supply arbitrary SQL, invent a provider endpoint, or bypass access settings. Centralize tool contracts and validation so a new model does not require rewriting providers or the UI.

## 3. Core information model

Keep these concepts distinct:

- **Investigation:** goal, target people/branch, user constraints, progress, and result.
- **Collection and source record:** where evidence comes from, stable external identity, access and provenance.
- **Record mention:** a particular person or role as represented in one document; initially independent of tree identity.
- **Evidence/claim:** original and normalized values, source location, extraction version, and uncertainty.
- **Assessment/hypothesis:** proposed identity or family links, supporting and conflicting evidence, alternatives, and dependencies.
- **Review draft:** exact proposed tree changes with selected/deferred items and dependency groups.
- **Job/step/search attempt:** resumable execution, budgets, retries, result completeness, and cancellation.
- **Decision/watch:** reviewer attribution and reasons, saved research preferences, and conditions for revisiting a question.

Use relational tables and bounded JSON for structured model outputs; keep frequently queried status/identity/version fields explicit. Store the evidence graph as relations in Postgres initially. Add database indexes around tree, investigation, source identity, job state, and affected person; add specialized search infrastructure only after workload measurements justify it.

Original source text and user corrections are separate versions. The tree contains accepted conclusions; evidence can retain multiple contradictory claims. Shared public-source caching must be separate from private tree assessments, and access-controlled provider material must retain its entitlement restrictions.

## 4. Main data flow

1. A person, question, manual search, upload, or hint starts or resumes an investigation. Validate user/tree access and load only eligible context.
2. The coordinator creates a bounded plan, using the collection catalog and current evidence. The workspace immediately shows persisted status.
3. The search gateway retrieves candidates with pagination and typed results. Manual filters and AI-generated constraints use the same query representation.
4. Selected records are hydrated. Structured data is preserved directly; images and prose enter the document-reading pipeline. Save source references before assessing conclusions.
5. The identity engine compares candidates and family context. It returns supported, possible, conflicting, or insufficient-evidence assessments with explicit alternatives.
6. If a useful discriminating question remains, the coordinator searches again within budget. Otherwise it saves an answered, partial, or unresolved outcome and prepares the review draft.
7. The user examines source passages and branch changes. Edits to candidates or transcription invalidate affected assessments and refresh the draft.
8. Approval rechecks permissions, relevant current tree values, dependencies, and evidence. Commit selected changes and citations together, then refresh the tree and investigation history.

For multiple family groups, approve each selected coherent group atomically. Retrying the same approval returns its original result. Stale or conflicting input produces a refreshed review rather than silently overwriting another family member's edits.

## 5. AI and matching approach

Use a state-machine coordinator with typed tools, structured results, and a bounded next-action policy. Start with explicit strategy rules informed by the model rather than an unconstrained recursive agent. The model can choose queries, interpret records, compare alternatives, and explain outcomes. Code enforces permissions, budgets, evidence references, structural constraints, and commits.

The matching stages are:

1. **Candidate retrieval:** exact, normalized, phonetic, date-range, and relative-based retrieval. Broad enough to find alternatives; no identity conclusions yet.
2. **Evidence features:** compare names, roles, dates, places, relatives, occupations, and source independence, retaining missingness and uncertainty.
3. **AI assessment:** evaluate shortlisted candidates together, including none-of-these. Reference specific evidence and distinguish a source statement from an inference.
4. **Family consistency:** test assignments across the household/record chain; preserve competing assignments and prevent circular support.
5. **Calibrated release decision:** apply evaluated policy for user-facing confidence/status, with abstention and human review.

Reuse the app's existing phonetic and edit-distance helpers as retrieval building blocks after testing them on record data. Their current search-ranking scores are not identity probabilities. Pin model/prompt versions for each release, and allow specialist transcription or stronger reasoning through adapters. Compare alternatives on the same evidence before promoting them.

Store the compact assessment and evidence references, not private model reasoning. A valid citation ID proves traceability; semantic support still requires evaluation and review. Keep first-pass document reading independent of the expected identity.

## 6. APIs and frontend integration

Expose a small authenticated API for investigation creation/read, search, run/continue/cancel, evidence retrieval, versioned draft edits, approval, and watches. Persist long-running work and return an investigation/job ID rather than waiting for the whole investigation in one request.

Use polling with backoff initially, serving only changes after a revision. Preserve an upgrade path to streamed progress without making streaming the source of truth. Reconnecting or reopening a tab reads the saved state.

Build the workspace from shared views: research home, advanced search/catalog, investigation findings, document inspector, comparison, proposed branch, and notes/history. Conversation calls the same operations as these views and links to concrete results. The tree drawer, overlay, standalone Records page, and existing tools workspace all open the same investigation context.

Maintain usable search and document review when AI is unavailable. AI failure cannot erase findings or prevent review of an existing draft. Explain incomplete provider searches separately from no matches.

## 7. Durable execution and safe persistence

Use database-backed jobs/checkpoints plus signed QStash delivery. Send IDs through the queue and retrieve authorized context server-side. Each worker performs a bounded step, saves its result, and schedules the successor. Use leases, idempotent step keys, and an outbox/recovery sweep to survive duplicate delivery or a crash between saving and scheduling.

QStash is a new dependency requiring provisioning; the existing Redis account does not imply it is configured. Verify deployed function time limits and recovery before enabling unattended deep research. Keep the existing scheduled hint trigger until its replacement is proven.

Reserve spend before external work, enforce shared provider limits, and stop subsequent steps on cancellation or revoked access. Preserve useful partial results at budget/time limits. Use the product plan's pilot defaults, then tune production budgets from measured cost per correctly resolved question.

Implement approval in one database transaction with an idempotency key and expected draft/tree values. Preserve existing history and undo semantics. Evidence fetching/model calls happen before the transaction; no external network calls are part of the commit.

## 8. Reuse and replacement

| Existing area | Approach |
| --- | --- |
| Authentication, tree permissions, visibility, storage | Reuse; extend policies for saved research and worker access. |
| Tree viewer and person entry points | Reuse; add proposed-branch and investigation context. |
| Provider adapters and structured extraction | Extend with capabilities, pagination, provenance, role preservation, and typed failures. |
| Fixed hint/person scoring | Retain as evaluation baseline and cheap features; replace as the final decision mechanism. |
| Current extraction/review contracts | Evolve through adapters into evidence-backed drafts to keep existing entry points working. |
| Component-local review queues and separate apply calls | Replace with persistent drafts and transactional approval. |
| AI clients, search helpers, GEDCOM import/export, history | Reuse tested pieces; verify record-specific behavior and source round trips. |

Primary code locations: `apps/web/lib/records` for the domain/engine, `apps/web/components/records` for views, and `apps/web/lib/search` for existing candidate-retrieval helpers. Add dedicated research modules within this structure, tree API routes, and additive Supabase migrations. Avoid a repository-wide rewrite.

## 9. Build order and reviewable increments

| Increment | Deliverable | Dependency / proof |
| --- | --- | --- |
| A1 — Contracts and benchmark | Core types, provider capability/result contract, curated public fixtures, and baseline evaluation. | Establish current retrieval and matching performance before changing decisions. |
| A2 — Evidence and retrieval | Catalog foundation, proper filters/pagination, normalized records, source locators, unresolved identity. | Retrieve known records beyond the first page and preserve original evidence. |
| A3 — Research runtime | Saved investigations, job delivery, bounded typed tools, budget controls, and recovery. | Close the browser and interrupt a worker; investigation survives. |
| B1 — Complete research journey | Shared visual workspace, manual search, AI investigation, document comparison, persistent draft. | One ancestor/question works end to end against real permitted records. |
| B2 — Tree approval | Dependency-aware selections, atomic commit, sources/history, stale-draft handling. | Repeated/concurrent requests cannot duplicate or partially apply changes. |
| C1 — Competitive coverage | Full-text/catalog browsing, related-record and external-tree leads, timeline/place view, quality checks. | Validate R01–R16 coverage against the product matrix, retaining explicit gaps. |
| C2 — Continuing research | Watches, prioritized hints, case notes, portable research, targeted rescans. | Changes revisit affected questions without flooding or resurrecting rejected hints. |
| D1 — Advanced family engine | Joint assignments, competing hypotheses, targeted searches, full branch preview, document escalation. | Pass hidden family-reconstruction and difficult-record cases. |
| D2 — Flagship validation | Comparative user study, scale/cost testing, model promotion process, staged rollout. | Meet the product plan's accuracy, utility, and parity gates. |

Build UI prototypes and collection-access diligence alongside A. C and D extend the same core; do not create a second AI system. Each increment should be a set of small reviewable changes with a working demonstration, not one giant replacement PR.

## 10. Verification, migration, and completion

Test providers with recorded fixtures plus bounded live public-record checks; test matching with held-out adjudicated families; test workflows with failures, duplicate delivery, and cancellation. Test approval/RLS at the database boundary and the full source-to-branch journey in the UI. Include adversarial evidence, misleading starting facts, and candidates missing from retrieval. Use the product plan's statistical gates rather than inventing separate technical accuracy targets.

Use additive migrations and feature flags. Keep old hints, citations, decisions, and links valid; legacy hints without full evidence stay labelled as leads until assessed. Backfill on demand or in bounded jobs, not a model call across every existing person at migration time. Disable old auto-apply behavior for Records while preserving unrelated AI settings.

Roll out on a branch, then opted-in trees, then the supported population. Monitor provider health, job age/retries, stale assessments, user corrections, budget exhaustion, review completion, and wrong-person reports. Rollback disables new research execution while preserving readable evidence and existing tree history.

The implementation is complete when the product parity checklist is verified, the AI-led end-to-end journeys work, the reliability/security tests pass, and the comparative quality gates are met. Provisioning, archive rights, and expert evaluation time remain explicit dependencies; they are work items to resolve, not capabilities to assume.
