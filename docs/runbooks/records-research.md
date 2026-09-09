# Records research: implementation and rollout

Status: implementation branch, 2026-09-09. This is a substantial first implementation of the product and technical plans, **not completion of every flagship acceptance gate**. No production migration, external account configuration, commercial archive agreement, or expert validation is implied by a Git push.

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

Applied to linked Supabase project `epbnjakpfvjfpzhnmszw`, matching this checkout's application URL. The repository deployment runbook identifies this as the shared staging/production database. Applied only the Records migrations; no application deployment or background-service activation was performed.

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
6. Configure existing `CRON_SECRET` and the scheduled recovery workflow's `DIGEST_SITE_URL`/`CRON_SECRET` secrets. The workflow also needs repository variable `RECORDS_RESEARCH_ENABLED=true`; its scheduled trigger operates from the default branch after merge. Preview/feature-branch pushes do not activate it. The cron route is `/api/cron/records-research`.
7. Enable the application flag on staging. Exercise the checks below. Only enable a production pilot after staging delivery/recovery, permissions, costs and real-source behavior have been validated. Wider launch remains gated by the product plan.

At implementation time the QStash variables, worker URL, model-cost ceiling and feature flag were not configured in this checkout. No credentials were created or external services enabled by this task.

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
- Turn `RECORDS_RESEARCH_ENABLED=false` to stop new workspace/worker research, and disable the recovery workflow variable. Jobs remain durable. Pause external queue delivery if necessary. To stop a particular run, use cancellation; disabling a flag cannot recall an external request already in flight.
- Keep the additive schema when rolling back application code. Do not drop evidence or undo approved genealogy data to roll back the feature. Use the existing reviewed history/revert workflow for a genuinely incorrect accepted change.
- Do not advertise partner collections as integrated, retrieval rankings as probabilities, or this branch as globally validated. The product plan's ambition and acceptance gates remain in force.

## Activation hardening — 2026-09-09

The first staging probe exposed a session redirect on the signed worker route. The worker now reaches its own signature check without requiring a browser login. The queue client uses the console's regional API URL, bounds publishing retries and forwards the Vercel automation bypass as a destination header on protected staging deployments. Deployment protection remains enabled.

The cost policy uses the published [Sonnet 5 prices](https://platform.claude.com/docs/en/about-claude/pricing) and [GPT-5.1 prices](https://developers.openai.com/api/docs/models/gpt-5.1), checked on 2026-09-09. Both provider attempts are reserved before calling either provider; failed and ambiguous attempts retain their reservations. The operator ceiling is 30 cents per complete call, with smaller requests reserving less. Standard/deep and daily limits remain enforced transactionally.

Because staging and production share a database, keep staging background research disabled after acceptance. Only production should operate the recovery scheduler. QStash can deliver an authenticated GET to `/api/cron/records-research` every ten minutes; use the dedicated `RECORDS_CRON_SECRET` as a forwarded Authorization header (the existing `CRON_SECRET` is also accepted for compatibility). Keep the GitHub recovery variable disabled while this schedule is active to avoid duplicate schedulers. A feature-branch push alone does not enable scheduled GitHub Actions.
