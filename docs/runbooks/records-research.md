# Records research: implementation and rollout

Update: the subsequent [branch-discovery pilot](branch-discovery.md) adds multi-source review, journaled undo, bounded opt-in discovery, and selected-collection indexing. Its migration and validation requirements are additive to this runbook. The historical completion ledger below is not a claim that the new pilot has passed independent genealogy evaluation.

Status: enabled production pilot, 2026-09-09. This is a substantial first implementation of the product and technical plans, **not completion of every flagship acceptance gate**. Hosted migration and service commissioning are recorded below. Commercial archive agreements and expert validation remain outstanding.

## What the branch implements

- A shared Dutch/English research workspace with saved investigations, questions, notes, paginated search, a collection catalog, full-text collection browsing, source inspection, evidence comparisons, branch review, timeline, checks, and HTML/JSON research packets.
- Open Archives indexed and full-text search using documented filters and continuation; full-page transcription retrieval and archive/accession/inventory browsing. WikiTree remains an external-tree lead. Search outages remain incomplete attempts, never proof of absence.
- Shared provider rate limiting, strict provider-setting reads, deceased and visible tree context only, authenticated operations and row-level read policies. Non-integrated catalog entries clearly describe their access limitations.
- Hybrid matching: deterministic candidate retrieval, AI comparisons with validated evidence/candidate references, alternative identities, and bounded household hypotheses. Original values and subsequent corrections are separate evidence versions. Ranking scores are not identity probabilities; no calibrated “supported” status is released yet.
- A bounded background coordinator that can search, hydrate, independently extract a full transcript, assess, translate, and finish. One saved step per signed queue delivery; transactional counters and conservative cost reservations; expiring leases, generations, cancellation, an outbox, and scheduled recovery.
- Persistent optimistic-version review selections, close-time save, stale-tree checks, and one authenticated, idempotent approval transaction for selected people, relationships, events, places, citations, scan/hint decisions, and existing change history. Legacy automatic links now require explicit approval.
- Weekly saved-query watches with atomic scheduling. They currently check the first page of the first successful saved query and expose additional pages; they are not comprehensive incremental archive monitoring.
- Regression tests, a native PostgreSQL integration harness, and an offline expert-evaluation gate. Synthetic fixtures test behavior and cannot establish genealogical accuracy or superiority.

## Hosted migration record — 2026-09-09

Applied to linked Supabase project `epbnjakpfvjfpzhnmszw`, matching this checkout's application URL. The repository deployment runbook identifies this as the shared staging/production database. Applied only the Records migrations. Application and background-service activation are recorded separately below.

- `202609090002_records_research.sql`: Records schema and transactional approval.
- `202609090003_records_function_permissions.sql`: explicit function grants for hosted Supabase's default privileges.

Both versions are recorded as applied in `supabase_migrations.schema_migrations`. Verified all 13 new tables have RLS enabled, no Records function is executable by `anon`, no private worker function is executable by `authenticated`, all six worker functions are executable by `service_role`, and authenticated approval remains available. The native PostgreSQL harness now reproduces hosted default function grants and tests the role boundaries as well as approval rollback and concurrency.

Post-apply verification caught the hosted default EXECUTE grants immediately after the schema migration. The follow-up migration removes those direct grants before restoring each intended permission. **Always apply both migrations before exposing the feature.**

## Verification performed on the implementation branch

The isolated production build passed using a separate checkout containing only Records changes and dummy public build settings. Records unit/component tests, targeted lint and the native PostgreSQL suite passed. The evaluation script's exact lower-bound boundary cases were checked independently. A real public Open Archives transcription and full-text search response were checked against the adapter contract.

The actual workspace component was also rendered with synthetic data and API stubs in an isolated local browser fixture. Desktop and 390-pixel layouts, investigation resume, branch review, disabled unselected dependencies, and Escape/focus restoration were inspected. This verifies those UI states; it is not a live authenticated staging or expert usability study.

## Plan completion ledger

“Building” means useful code exists but the product plan's completion evidence is still outstanding. Nothing below is marked verified on the strength of a mocked test.

| Requirement | Status | Remaining acceptance work |
| --- | --- | --- |
| R01 Catalog/discovery | Building | Broader collection metadata, jurisdiction/period routing, real access agreements and coverage measurement. |
| R02 Advanced and AI search | Building | Expert recall benchmarks, natural-language constraint usability, historical-name and relative-search evaluation. |
| R03 Full text/browsing | Building | Multi-page examination of image-only registers; coverage and retrieval benchmarks. Provider transcripts and inventory browsing are implemented. |
| R04 Automatic hints | Building | Evidence-based ranking across all hints and measured useful-find rates. Existing hint generation remains available. |
| R05 Related-record discovery | Building | Joint identity resolution and coherent family reconstruction across multiple independent documents. The current coordinator follows leads but reviews each source separately. |
| R06 External trees | Building | Source-chain tracing, copied-source detection, additional approved providers. WikiTree leads are integrated. |
| R07 Reading/translation | Building | Multi-page image navigation, passage/region alignment, handwriting and critical-field expert evaluation. Existing scan extraction and full-transcript reading are integrated. |
| R08 Comparison/source linking | Building | Broader concurrent-review and expert comparison trials. Atomic citation approval is tested. |
| R09 Family additions | Building | Multi-source branch groups and discovery of shared new-person identities across documents. A household from one record can be reviewed and committed together. |
| R10 Historical names/languages | Building | Specialist patronymic, alias and historical-place normalization; stratified recall and identity benchmarks. |
| R11 Timeline/place research | Building | Historical jurisdiction reasoning and richer source-backed event comparison. A source timeline and place filters are present. |
| R12 Tree checks | Building | Investigated, sourced resolutions of duplicates and missing evidence; more nuanced chronology checks. |
| R13 Saved work | Building | Large-case storage/indexing and complete rejected-hypothesis workflows. Cases currently cap saved leads at 500 and searches at 100, explicitly reporting capacity limits. |
| R14 Updates | Building | Multi-query incremental rescans, collection change cursors and deduplicated meaningful notifications. Weekly first-page watches are implemented. |
| R15 Collaboration/export | Building | Research-specific reviewer discussion/conflict UX and portable fact/relationship evidence formats. Shared permissions, attributed steps, notes and research packets are present. |
| R16 Upload/import | Building | Expert evaluation of import-derived research starting points and duplicate prevention across imported material. Existing scans use the same persistent evidence and approval path. |

The next implementation milestone is multi-source identity groups and atomic branch approval with several source records. Build that before presenting this as the completed flagship. Then complete the remaining ledger items and run the product plan's real-data and competitor studies. Additional archive access and independent reviewers are external dependencies; they cannot be supplied by application code.

## Deployment order

1. Review and apply `supabase/migrations/202609090002_records_research.sql` and `supabase/migrations/202609090003_records_function_permissions.sql` together in a staging Supabase project with the existing migrations. Both are already applied to the currently linked shared database (see the hosted migration record). The schema migration is additive and transactional. The native PG harness uses minimal Supabase auth/storage stand-ins and does not replace staging Supabase validation.
2. Deploy the application commit to staging with `RECORDS_RESEARCH_ENABLED=false`. **The new atomic approval route also serves legacy Records reviews, so the migration is required even while the workspace flag is off.** Verify existing scan/hint review, citation creation and history using test records.
3. Configure shared Redis using the app's existing Redis variables. All Open Archives requests, including legacy calls, now use a common three-per-second gate; missing or unhealthy Redis fails closed. Verify provider settings against both enabled and disabled adapters.
4. Configure `QSTASH_URL` from the regional console, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, and `RECORDS_WORKER_URL=https://<staging-host>/api/records/worker`. The exact public URL participates in signature verification. Provide the existing service-role Supabase configuration and AI provider configuration through the deployment secret store.
5. Set `RECORDS_MODEL_CALL_CEILING_CENTS=30` for the priced policy in `lib/records/research/model.ts`. Each call reserves its own conservative bound (not the entire operator ceiling), including both a potentially billed primary timeout and the backup call. The policy pins Sonnet 5 and GPT-5.1 (2025-11-13), disables server-selected fallbacks/cache writes/SDK retries, bounds input including schema to 64,000 UTF-8 bytes plus overhead and output to 3,200 tokens. Reprice this policy before changing models or when prices change; actual token usage is retained for comparison. No confidence promotion is authorized by configuring a model.
6. Configure a dedicated `RECORDS_CRON_SECRET` and a QStash schedule delivering an authenticated GET to `/api/cron/records-research` every ten minutes. Keep the alternative GitHub recovery workflow disabled while this schedule operates. If switching to GitHub, configure its `DIGEST_SITE_URL`/`CRON_SECRET` secrets and repository variable `RECORDS_RESEARCH_ENABLED=true`; scheduled triggers run from the default branch.
7. Enable the application flag on staging. Exercise the checks below. Only enable a production pilot after staging delivery/recovery, permissions, costs and real-source behavior have been validated. Wider launch remains gated by the product plan.

QStash credentials, regional URL, destination URLs, dedicated recovery credential and a 30-cent model-call ceiling are configured in Vercel Preview and Production. Staging and production share a database, so staging research must return to disabled after commissioning.

## Staging acceptance checks

- Create and reopen an investigation; change filters, paginate, browse an accession, read a full transcript, correct a field, save notes, and export. Compare citations and originals to the holding archive. Check mobile layout and keyboard/dialog navigation on real browsers.
- Run a bounded research question using a deceased test ancestor with a namesake. Confirm actions and cited alternatives remain reviewable and there is no automatic tree mutation.
- Send duplicate queue deliveries; interrupt a worker; let its lease expire; trigger recovery; cancel during a step; revoke requester membership and provider access. Check that obsolete workers cannot spend or checkpoint after losing their lease.
- Stop delivery temporarily and confirm outbox recovery resumes. Repeat the weekly-watch scheduler concurrently and verify one due watch produces one job.
- Edit a candidate from another session while reviewing. Confirm stale approval is rejected. Select only part of a household and confirm skipped dependencies are excluded.
- Retry the same approval concurrently. Verify one result, one source, expected citations and history, one hint/scan decision, and no half-applied branch on failure.
- Inspect `research_jobs` counters/error/lease/generation fields, `research_steps`, and `research_spend`. Compare real billed costs to reserved ceilings. Test the standard 50-cent/deep 300-cent limits and daily tree 1,000-cent/global 5,000-cent caps.
- Run the independently adjudicated evaluation protocol in `docs/research/records/evaluation.md`. Historical datasets, expert annotation and comparator studies have not been completed by this implementation.

## Local verification

From `apps/web`:

```sh
npx vitest run lib/records
npx tsc --noEmit --pretty false
npx eslint lib/records/research lib/records/providers/rate-limit.ts components/records/ResearchWorkspace.tsx components/records/CollectionBrowser.tsx components/records/RecordReviewPanel.tsx 'app/api/trees/[treeId]/records' app/api/records app/api/cron/records-research
npm run build
```

From the repository root:

```sh
python3 apps/web/scripts/test-records-db.py
```

The database harness creates and removes an isolated native PostgreSQL 16 cluster, applies tracked migrations plus both Records migrations, and tests permissions, rollback, optimistic versions, citation/hint history, lease recovery, budget/cancellation, watch scheduling and concurrent approval retries. Set `RECORDS_PG_BIN` if the native binaries are installed elsewhere. It does not read production database credentials.

## Operational limits and rollback

- Current worker context supports at most 20,000 eligible persons/40,000 relationships. Larger cases fail explicitly. Research JSON is bounded; large investigations should be split instead of losing old findings.
- Full-transcript first-pass AI reading is bounded to the first 30,000 characters and labels truncation. The complete provider transcript remains saved. This is not complete multi-page handwriting recognition.
- The first workspace uses backoff polling and loads eligible tree context for detail checks; incremental version polling and large-tree performance work remain.
- Turn `RECORDS_RESEARCH_ENABLED=false` to stop new workspace/worker research, and pause the QStash recovery schedule (or disable the workflow variable if using GitHub). Jobs remain durable. Pause external queue delivery if necessary. To stop a particular run, use cancellation; disabling a flag cannot recall an external request already in flight.
- Keep the additive schema when rolling back application code. Do not drop evidence or undo approved genealogy data to roll back the feature. Use the existing reviewed history/revert workflow for a genuinely incorrect accepted change.
- Do not advertise partner collections as integrated, retrieval rankings as probabilities, or this branch as globally validated. The product plan's ambition and acceptance gates remain in force.

## Activation hardening — 2026-09-09

The first staging probe exposed a session redirect on the signed worker route. The worker now reaches its own signature check without requiring a browser login. The queue client uses the console's regional API URL, bounds publishing retries and forwards the Vercel automation bypass as a destination header on protected staging deployments. Deployment protection remains enabled.

The cost policy uses the published [Sonnet 5 prices](https://platform.claude.com/docs/en/about-claude/pricing) and [GPT-5.1 prices](https://developers.openai.com/api/docs/models/gpt-5.1), checked on 2026-09-09. Both provider attempts are reserved before calling either provider; failed and ambiguous attempts retain their reservations. The operator ceiling is 30 cents per complete call, with smaller requests reserving less. Standard/deep and daily limits remain enforced transactionally.

Because staging and production share a database, keep staging background research disabled after acceptance. Only production should operate the recovery scheduler. QStash can deliver an authenticated GET to `/api/cron/records-research` every ten minutes; use the dedicated `RECORDS_CRON_SECRET` as a forwarded Authorization header (the existing `CRON_SECRET` is also accepted for compatibility). Keep the GitHub recovery variable disabled while this schedule is active to avoid duplicate schedulers. A feature-branch push alone does not enable scheduled GitHub Actions.

## Live service commissioning — 2026-09-09

The EU QStash queue is used for signed, retried delivery of durable research steps; it does not perform matching or store the genealogical archive. Schedule `familytree-records-recovery` delivers an authenticated GET to the production recovery route every ten minutes. No paid plan was purchased.

Vercel functions use `fra1`. Real Open Archives requests timed out from the previous US function region; the same requests succeeded from the EU region. The build machine may still run in `iad1`; the deployed function region is the relevant setting. Preview deployment protection stays enabled, with a destination-header bypass for signed queue deliveries.

The configured Anthropic organization currently rejects requests as disabled. OpenAI fallback `gpt-5.1-2025-11-13` successfully performs research. Both provider attempts remain covered by the cost reservation. Each has a 35-second timeout; the worker has a 120-second duration below its 180-second database lease. The project has Fluid compute enabled, which supports this duration on the existing plan. Restore the Anthropic account separately if the primary provider is desired.

Live commissioning exposed unsupported archive filters and incomplete model actions. Source-grounded archive codes, strict structured output and action-dependent schemas now require actual retrieved identifiers and the fields needed for each action. A failed production trial was rolled back and recovery paused before the final correction; empty assessments and invented claim, mention or candidate identifiers are now rejected by the model response schema as well as server validation. The model schema mirrors the same bounded evidence window supplied in the prompt. A direct live assessment of the previously failing record passed the server citation validator.

Verified using one disposable synthetic account and tree: real archive search and indexed-record hydration, signed queue dispatch, protected-preview delivery, authenticated application operations, duplicate terminal-job delivery, membership revocation before delivery, cancellation, and expired-lease recovery. The AI did not add people, relationships, sources or approvals. These are operational checks, not evidence of genealogical accuracy.

The release integrates the latest collaboration changes from `origin/main`. Its hosted UUID follow-up now uses version `202609090004`, because `202609090003` is already registered for Records function permissions in the shared database. Both histories are preserved; do not reuse a migration version across feature branches.

### Activated release and final acceptance

Application release: `e4d1acbac2ba53cf7f95c8fa04974581917a6639`, including the existing collaboration and print-customization updates. The same committed source passed staging before the production rebuild. Verified production deployment `dpl_55jZtYkRHKqPF5FibJNcWARG9ASd` and staging deployment `dpl_FVYV7FmnEKeowkpimkEKqMG9dQRV`, both `READY` in `fra1`. Concurrent deployments were reconciled before the final production promotion; the combined release is pushed to `main` and `codex/records-production-release`.

- Production research is enabled; staging research is disabled. Recovery schedule `familytree-records-recovery` is active, every ten minutes, targeting production only.
- Clean combined checkout: typecheck, lint (zero errors, one existing warning), **1,899 passing tests / eight skipped**, and production build passed. The native Records and collaboration PostgreSQL suites passed, including concurrent operations and the hosted UUID regression. Migration version `202609090004` is registered for the collaboration follow-up; Records retains its original applied `202609090003` permissions version. A hosted permission recheck found zero Records functions executable by `anon`.
- A fresh production UI case completed four AI steps: one live archive search, one full indexed record retrieval, source assessment and conclusion. It retained nine search hits and one evidence record, reserved 44 cents against the standard 50-cent limit, and finished with no job error. Source dates and places are included in the model context and citeable claims. It correctly rejected an 1844 birth record as inconsistent with the synthetic target's 1800 birth date, rather than creating an identity link.
- A deliberately expired lease on that disposable case recovered through QStash → authenticated production cron → signed worker and completed in one model call, reserving 14 cents. Earlier live probes covered cancellation, revoked membership and duplicate terminal deliveries. Worker/cron/Records endpoints reject unauthenticated requests; the dedicated recovery credential succeeds.
- The final disposable tree still contained exactly its one synthetic person, with zero relationships, sources or approvals. The test tree and test account were then deleted. Conservative spend audit entries were retained; uncertain provider attempts were not refunded. Temporary deployment credentials were removed from the local commissioning files.

This activates the bounded research service for a production pilot. It does **not** complete the flagship ledger, establish genealogical accuracy, prove superior archive coverage, or replace human review. Broader archive integrations, joint multi-source family reconstruction, performance studies and independent expert/competitor benchmarks remain release gates for the full ambition.

## Hint review and supporting sources — 2026-09-09

Both the Records inbox and person drawer open `HintReviewDialog` directly. Its shell is eager; the review panel loads inside it. Research readiness no longer reroutes a direct review into an investigation. Research drafts retain their save-before-approval flow, and successful approval now updates the host while leaving the result visible. The `records-changed` browser event refreshes mounted hint lists; tree reviews also reload the tree and its counts.

Hint groups retain every underlying source and individual decision. Full extracted assertions are grouped by person and normalized fact signature; differing dates/places remain separate. Older summaries are grouped as **related records**, not assertions: an archive event location is not necessarily the matched person's birthplace. Weak/incomplete summaries stay separate. A read-only sample of 500 pending production hints contained 83 repeated person/event/place groups; the sampled ten-row group had ten distinct source IDs. No records were deleted or accepted in this audit.

`summary.extractedFacts` is an optional additive JSON property, written server-side only after authorized resolution of an unambiguous match. Existing rows need no migration or backfill. Hint reads compare these values against current person fields, so a person edit changes the assessment on the next read. Resolving a source does not itself approve its identity or modify genealogy facts. Rollback can leave this optional property intact.

The resolver fetches only visible person matching fields through caller RLS and paginates to preserve large-tree candidate coverage. Public document hydration coalesces concurrent requests per server instance, allows 300 ms for a cache read, and bounds archive calls plus a single transient retry to eight seconds. Invalid/missing documents are not retried. Cache writes use Next `after()`. Logs separate authorization, person fetch, cache, archive attempts, and plan construction; responses include a total `Server-Timing` duration.

Verification for this change: all 215 records tests passed, changed records files passed ESLint, and TypeScript passed. An isolated production build (`NEXT_DIST_DIR=.next-records-check npm run build`) also passed. Tests cover grouped sources, date precision, updated assessments, both review entry points, research-readiness races, close/switch/retry behavior, approval notification, authorization, candidate pagination, and hydration deadlines. The hosted PostgREST matching projection was checked read-only and returned HTTP 200. Visual desktop/mobile checks and the 100 ms browser-paint measurement remain unverified because the browser tool blocked navigation to the local application; synchronous dialog rendering is covered by component tests.

## Large-tree context recovery — 2026-09-10

Two user-triggered runs stopped with `context_no_longer_visible` before any model, search, hydration or spend reservation. The worker requested 20,000 people but PostgREST returned its 1,000-row maximum out of 8,194 eligible people, omitting one of the investigation's three context IDs. The person was not hidden or living; the response was incomplete.

Worker reads now page people and relationships in stable ID order, respecting server-imposed page sizes. The existing deceased/visibility filters and 20,000-person/40,000-relation ceilings remain. Missing pages and changed counts fail explicitly before model work. A read-only check using the new pager loaded all 8,194 eligible people and found every stored context ID; no AI was called. Stopped runs now display a localized explanation rather than only returning the run button to idle. Existing partial jobs are retained; the user can start a new run normally.

Validation: 248 records tests, TypeScript, changed-file ESLint and production build passed. Regression coverage includes relatives and relationships beyond row 1,000, lower server page caps, incomplete results, changed counts and localized failure explanations.

## Research run accounting and scope (2026-09-11)

Apply `202609110001_research_run_accounting.sql` before deploying/enabling
`RECORDS_RESEARCH_V2_ENABLED=true`. The migration is additive. The flag defaults
to false; new manual runs then opt into ledger version 2. Existing and scheduled
jobs retain legacy reservations and their existing allowances. Do not convert
an in-flight job or retroactively label its reserved cents as usage.

Version 2 snapshots budget (10–1000 cents), locale, geographic scope and the
optional predecessor run. Standard/deep search, document and AI-step limits
remain separate. Tree/global daily ceilings include both legacy reservations
and settled plus pending version-2 usage. Selecting a maximum does not guarantee
other concurrent runs leave that amount available; each attempt is checked again.

The ledger uses integer billionths of USD, with pricing version
`2026-09-11-standard`. Verified standard rates per million tokens:

- GPT-5.1: input $1.25, cached input $0.125, output $10.
  Source: https://developers.openai.com/api/docs/models/gpt-5.1
- Sonnet 5: input $2, cache read $0.20, 5-minute cache write $2.50, output $10.
  Source: https://platform.claude.com/docs/en/about-claude/pricing

Research still pins the two models, disables SDK retries and cache writes, and
reserves each provider separately immediately before requesting it. OpenAI's
cached tokens are included in prompt tokens; Anthropic's are separate. Refusals
and responses that later fail parsing still settle their reported usage.
Dashboard comparisons must use the same provider, API project and time window;
estimated usage is not an invoice.

Unknown timeouts, absent usage, unexpected model IDs and failed settlement writes
retain their reservations. Inspect `research_attempts` by job ID; do not infer a
free call from a missing response. A service-role operator can reconcile a known
attempt with `research_attempt_settle` using verified provider usage, its original
pricing version, outcome and request identifier. Duplicate identical settlement
is harmless; conflicting settlement raises an error. Settlements apply to the
original reservation day and survive cancellation/lease expiry. Do not expire
unknown holds automatically. Historical step rows without a proven model/usage
pair are intentionally not backfilled.

The pre-run scope fetches the selected person's notes independently of the slim
tree payload, plus up to 50 dated life events. Place recognition is conservative:
explicit country names and a small curated city vocabulary; unknown or historical
names need a user country override. Notes establish leads, not nationality or
birthplace. Family context remains bounded, always including the target first.

Polish sources are **manual-only** in this release:

- https://www.szukajwarchiwach.gov.pl/ — descriptions, collections and scans;
  no verified automated interface enabled.
- https://geneteka.genealodzy.pl/ — PTG vital-record indexes; scans may be absent.
  Access terms: https://geneteka.genealodzy.pl/ogenetece.php?lang=pol&op=about

Do not turn these catalog entries into scraping adapters without verifying an
allowed access mechanism. Unsupported country coverage stops before paid work;
WikiTree, when enabled, is explicitly an international tree lead, not an archive
record search. The worker rejects Open Archives searches outside the supported
scope, including PL filters incorrectly treated as Polish integration.

Validation/activation:

1. Run `python3 scripts/test-research-accounting.py` (PostgreSQL 16+; `PG_BIN` can
   select its binary directory). This starts a disposable local server, loads
   actual legacy reservation wrappers against minimal surrounding tables, applies
   the new migration, and checks settlement, cancellation, ACLs, budgets and
   concurrent reservations. It never connects to hosted Supabase.
2. Run targeted records/provider/API/UI tests, TypeScript, lint and the production
   build. Use mocked paid providers; do not run paid tests against real ancestors.
3. Apply the additive migration in the staging deployment's database, deploy with
   the flag enabled there, and verify custom budget, language, scoped routing,
   terminal status and cost labels. Our hosted staging currently shares production
   data: avoid changing real genealogy or enabling the staging recovery scheduler.
4. Enable the flag in production only after staging acceptance. Leave existing
   queue recovery and scheduled-run budgets unchanged. Turning the flag off stops
   creation of new v2 runs; already-created v2 jobs must retain the new worker code
   until drained. Do not roll back the schema or worker while v2 jobs are active.

Monitor `research stopped` reasons, `research settlement failed`, unknown attempts
and provider breakdowns. Logs include job/attempt IDs and stop codes rather than
person dossiers. Inspect unsettled attempts with a read-only aggregate:

```sql
select provider, outcome, count(*), sum(reserved_nanos)/1e9 as pending_usd
from research_attempts where cost_nanos is null group by provider, outcome;
```
