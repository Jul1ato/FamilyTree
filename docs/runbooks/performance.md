# Performance verification and release

Staging shares production's database. Use an isolated checkout and disposable loopback services for every fixture, repeated browser run, write experiment and SQL regression test. Never point the benchmark at a hosted app or database. Keep credentials, raw family data and unsanitized production queries out of reports.

## Reproduce the environment

In `apps/web`, run `npm ci` and `npx playwright install chromium`. Install native PostgreSQL 17, PostgREST 14.5 and Redis locally. No paid service is required. Run these in separate terminals, from `apps/web`:

```bash
PERF_ARCHIVE_FIXTURE=1 \
RECORDS_POSTGREST_BIN=/path/to/postgrest \
DYLD_LIBRARY_PATH=/opt/homebrew/opt/postgresql@17/lib/postgresql \
npm run perf:environment
```

```bash
python3 scripts/perf/redis.py
```

The first command initializes PostgreSQL on 55432, PostgREST on 55434 and the auth/storage gateway on 55433. It applies migrations and seeds 13,307 synthetic people, 64 synthetic images, one archive hint and collaboration settings. The second starts ephemeral Redis on 55436 and an HTTPS REST adapter on 55435, with a temporary local certificate. Ctrl-C removes each disposable service. No login service, archive or hosted Redis receives fixture data.

For the **before** database only, set `PERF_MIGRATION_LIMIT=202609130002` on the environment command, then apply the independent source migrations 202609140001/002 and Polish reconciliation 202609141000 to match baseline `6dbcaa7`. Do not apply performance migrations 202609141001–1003 to the before database. Build the frozen baseline in a separate worktree. Use the implementation's absolute `scripts/perf/app.mjs` path from that worktree's `apps/web` directory so the same fixture configuration/preloads apply to both versions.

```bash
PERF_ARCHIVE_FIXTURE=1 npm run perf:app -- build
PERF_ARCHIVE_FIXTURE=1 npm run perf:app -- start
```

```bash
node scripts/perf/transport.mjs
```

The disposable PostgreSQL server explicitly starts with `jit=off`, matching production for both application variants and all PostgREST pool connections. The comparison controller verifies this setting and records it in `status.json`.

The app listens on 3001; the browser uses the gzip proxy on `http://127.0.0.1:3000`. Local Next does not reproduce the hosted CDN's response compression by itself. The proxy preserves streaming SSR and changes only the fixture Supabase CSP origin from HTTPS to HTTP; deployed CSP is unchanged. The wrapper refuses application `.env` files and removes hosted service credentials. With `PERF_ARCHIVE_FIXTURE=1`, Research, Research v2 and Branch discovery are explicitly enabled in both builds. Automatic research remains unscheduled because no QStash credentials are configured. Its test preload returns a synthetic archive record and intentionally rejects external AI generation, allowing chart-failure behavior to be measured without charges. Redis limiter Lua and immutable archive-cache behavior still run normally.

Ignored `fixture-env.json`, `fixture-session.json` and `fixture-redis.json` contain only local session/configuration material, and must not be committed. `perf:seed` is available for an already migrated empty database; it rejects non-loopback targets, connection overrides and nonempty archives.

## Browser measurements

```bash
PERF_JOURNEYS=scripts/perf/all-journeys.json \
PERF_OUTPUT=/private/output/journeys.json npm run perf:journeys
```

The runner uses 30 randomized blocks per desktop/mobile profile, four states per journey, fresh contexts for cold storage, retained caches for warm visits and real 31-second expiration waits. Inactive contexts are frozen. Full sweeps run sequentially; avoid builds, heavy tests or SQL experiments during them. A one-second runner heartbeat rejects a scheduling gap over ten seconds (including lid sleep) and records the interruption in the raw report. Do not count an interrupted block as valid timing evidence. Sources supports verified recovery of complete earlier blocks as described below; the whole interrupted run never becomes an uninterrupted pass. The state and Sources correctness checks apply the same guard so a long sleep cannot masquerade as the intended 31-second cache expiry. Each independent repetition resets only the disposable Redis `ratelimit:*` keys so the robot does not exhaust a previous repetition's quota. Immutable archive cache entries remain warm, and deployed rate limits are unchanged.

Use `PERF_SMOKE=1` for selector validation with no accepted samples; `PERF_PROFILES=desktop` or `mobile` can select one profile. Smoke output/snapshots belong in the private output directory. Failed journeys remain errors; do not remove them from the final sample counts. Use `baseline-6dbcaa7-journeys.json` for the frozen baseline. Current `all-journeys.json` reflects the later navigation merge: Photos is a direct link, so the obsolete photos-menu step is removed; gallery and subsequent steps retain their names/readiness for comparison. The manifest has actual start/step readiness selectors, optional mobile controls, URL transitions, select actions, history actions and downloads. Readiness checks real data, decoded images and React 19's hydrated control attachment, followed by a paint. It does not use network idle or skeletons.

Desktop: 1440×1000, unthrottled. Mobile: 390×844, 4× CPU slowdown, 150 ms latency, 1.6 Mbps down, 750 Kbps up. Chromium version is stored in JSON. LCP is the actual PerformanceObserver metric. Click feedback, usable content, background refresh and optional PDF completion are separate. `usableMs` includes Playwright actionability. New `clickToUsableMs` and `clickToFeedbackMs` start at the browser click and are null when a document reload loses that timestamp; non-click actions do not reuse an earlier click. The frozen baseline's legacy `interactionToUsableMs` was captured after optional work and must not be used as ordinary interaction latency or as the usability comparison. Compare `usableMs` and use PerformanceObserver event durations for ordinary interaction latency. HTTP/Supabase duration is not SQL execution. Expected AI-fixture failures remain recorded and must be distinguished from required content failures when reviewing logs. New output records sanitized HTTP error paths/statuses; the frozen baseline has only its original error codes.

```bash
python3 scripts/perf/summarize.py /private/output/after.json \
  --compare /private/output/before.json --output /private/output/comparison.json
```

Report median, nearest-rank p95, all sample counts, errors, bytes, requests and unmeasured milestones. Budgets remain 100 ms feedback, 300 ms warm usability, 1.5 s desktop cold, 2.5 s mobile cold and 200 ms ordinary interactions. Any missed target stays open with a measured cause and next action.

## Resuming comparisons after laptop sleep

Sources compares both application variants inside each independent randomized block. The controller can retain every whole block that finished before a recorded scheduling interruption and repeat the entire partial block. It never selects by latency, replaces a complete slow block, drops a browser/HTTP failure, or mixes hosts. Database health still requires one uninterrupted sixty-minute window and cannot be recovered this way.

Use a clean committed checkout and a new output directory:

```bash
python3 scripts/perf/compare.py --suite sources --profiles desktop,mobile \
  --resume-sources /private/prior-run/journeys-sources.json \
  --confirm-same-host --output /private/recovered-run
```

`--confirm-same-host` is required only for older raw runs that predate host fingerprints; the operator must know they ran on this exact computer. OS/architecture, browser, viewport, manifest, JIT setting, application and measurement-engine code must match. Only documentation and recovery-controller changes are allowed between the recorded commits. Every resumed fragment uses a newly seeded identical local fixture and the usual unmeasured warm-up. The report records these separate fragments and all retained/excluded blocks rather than claiming uninterrupted execution.

If interrupted again, supply each original raw report with another `--resume-sources` argument, including the new `journeys-sources-desktop.json` and/or `journeys-sources-mobile.json` files that exist. Do not supply an already-combined report. Original files remain unchanged and their SHA-256 digests are recorded. Completion still requires thirty unique full blocks per requested profile, each containing both variants and all four states. Run `python3 -m unittest discover -s scripts/perf -p test_block_recovery.py` to verify the recovery rules.

For main-page comparisons, use `--suite main` with `--resume-main-before /private/prior/journeys-before.json` and/or `--resume-main-after /private/prior/journeys-after.json`. Repeat either argument for subsequent original fragments such as `journeys-before-mobile.json`. Baseline and after blocks stay separate; every required profile/journey/state still needs thirty samples in each arm. Real browser/HTTP errors prevent recovery. Only the existing synthetic HTTP 500 at `/api/trees/:id/insights/briefing` in the Insights journey is allowed, and its error records remain in the combined output. The ten recovery tests verify this exception cannot hide a page error or another failing endpoint.

## SQL and correctness

Run `npx tsx scripts/perf/hydration-correctness.mts` from `apps/web` for the streamed-page hydration regression. It bundles the actual scroll pane with Next's bundled production React runtime, substitutes only navigation/session context, and runs in an empty browser document without any service or credentials. Thirty positive controls must reproduce React's host replay mismatch; thirty protected panes must retain both their server container and content without errors. Removing the fragment from the real component makes the check fail. The comparison controller includes this check and records its result before starting fixtures.

```bash
npm run perf:db -- --url postgresql://127.0.0.1:55432/postgres \
  --person-page --output /private/output/sql.json
python3 scripts/perf/compact-plans.py /private/output/sql.json
```

Omit `--person-page` on the old schema. `db.py` runs 30 read-only EXPLAIN ANALYZE/BUFFERS repetitions per role/query. Use clean restored fixtures for comparable reads. `sql-review.py` records nested plans, the rejected candidate and rollback-only writes; `write-session.py` compares sustained write overhead in a separate local clone. Never run these against production or reset production statement statistics. `compact-plans.py` retains every timing/trigger sample and the nearest-p95 full plan per role/query/arm. Reports may include only synthetic or properly sanitized data.

From `apps/web`, run TypeScript, ESLint, Vitest and a production build. From the root, run:

```bash
RECORDS_POSTGREST_BIN=/path/to/postgrest \
DYLD_LIBRARY_PATH=/opt/homebrew/opt/postgresql@17/lib/postgresql \
python3 apps/web/scripts/test-records-db.py
```

The native harness applies the actual migrations, validates RLS/revisions/rollback/projection equivalence, runs concurrent edits and confirms the recovery's conflict paths and the new research-note conflict produce one PT409 HTTP response. Do not replace these with production-connected tests.

## Cache and revision rules

The query key includes user, tree, current access scope, resource and normalized parameters. Browsing freshness is 30 seconds; inactive entries expire after five minutes. The store caps at 100 entries/10 MiB, shares pending requests, cancels work without consumers, ignores superseded responses and retains prior content on refresh failure. Authorization failures clear inaccessible state. Cross-tab messages carry invalidation metadata only. Graphs, medical records, hidden-inclusive payloads and actionable approval plans stay outside this shared cache.

IndexedDB v2 deletes unscoped legacy entries. Keys include user/tree/access/visible/schema version, and require an authorized tree context. Ordinary graphs remain in this separate cache. Session changes cancel writes and clear persistent data. View state is session-scoped and delayed writers cannot repopulate it after sign-out.

Transactional statement triggers increment graph/Insights/access counters once per affected tree in deterministic order. Referenced places, cross-tree dependencies, visibility, membership/ownership changes, bulk statements and rollbacks are covered. Missing revision rows fail; they never mean unchanged. `get_tree_payload_snapshot` returns payload and version from the same MVCC snapshot. Old version strings force a full read; later unchanged ordinary reads return 204. Hidden-inclusive reads remain separate.

Insights authorizes before cache access, keys compact statistics by data/access revisions, normalized scope/comparison, UTC date and calculation version, and retries a changed computation once. Cache lifetime is 15 minutes; evidence remains current/paginated and responds 409 to a mismatched expected snapshot. AI starts after charts are ready. Print caches its dedicated graph/layout separately from presentation options and generates PDFs in a worker on demand. Person pages fetch direct relatives first; editing explicitly loads the full current context before enabling graph-dependent controls.

## Release, monitoring and rollback

Freeze the tested commit after integrating current main without overwriting another checkout. Apply additive migrations only after local correctness/performance review and a valid pre-release health window. Remote application is a production change because staging shares the database. Backfill and verify revision rows, permissions and compatibility before switching reads. Preserve PT409, explicit conflict retry, research hashes/accounting and scheduler controls.

Use `scripts/deploy-test.sh`, perform a limited authenticated staging smoke, and observe database health for 60 minutes. After staging passes, fast-forward `main` to the **same tested commit** so Vercel’s native Git integration rebuilds it with production settings. If a merge commit is needed, stage that commit before pushing it. The old GitHub deployment workflow is removed; `scripts/promote-prod.sh` is a manual fallback only. Capture the prior production deployment ID/URL and actual deployed SHA before promotion. A deployment built with preview settings cannot simply be repointed to production.

```bash
python3 apps/web/scripts/perf/monitor.py --project PROJECT_REF --minutes 60 \
  --output /private/output/health.json
```

The monitor is read-only, authenticates through the existing CLI session or configured management token, and records rollback counters, connection use and sanitized error codes. Completion of a time window alone is not a pass. Stop on renewed PostgREST timeouts/retries, authorization/cache errors, warm-tree p95 regression over max(10%,50 ms), or unexplained sustained write regression over 10%. Investigate absolute and relative write changes rather than hiding a small-denominator effect. Repeat the limited production smoke and 60-minute observation after promotion.

Roll back the application independently to the captured previous **production-configured** build if a gate fails. Retain additive revision/projection schema and the Supabase recovery correction. Never restore application-conflict SQLSTATE 40001. Record exact commits, deployment IDs, migration ledger, measurements, checks and remaining failures in the plan/results ledger.

### September 14 migration ledger reconciliation

The live ledger already contains `202609140001_archived_source_pdfs` and
`202609140002_sourced_person_updates`. Their checked-in SQL was recovered from
the existing workspace and compared with every deployed ledger statement
(identical apart from whitespace and statement delimiters). These already applied
additions must not be reapplied. The Polish constraints were also already present,
but the upstream Polish file reused version 202609140002. It now has the unique,
idempotent reconciliation version `202609141000_polish_locale`. Performance uses
`202609141001_tree_read_revisions`, `202609141002_person_page_projection` and `202609141003_conditional_payload_places`.
The live ledger subsequently added `202609142001_family_story_research` and `202609142002_tree_source_library`; retain those applied migrations and add `202609149001_research_note_conflict_code` to prevent serialization retries on stale research edits. Sources optimization uses the verified migrations `202609149002_source_library_visibility` and `202609149003_source_library_person_search`. The latter disables JIT within this bounded read function only; PostgreSQL restores the caller setting on return. Verify these version/name pairs against the live ledger immediately before applying.
The final frozen browser baseline includes these independent source changes, Branch discovery and current membership controls.

`payload-review.py` compares the original graph with conditional place lookups, including twelve exact role/visibility/cross-tree equivalence cases. `research-picker.py` profiles the bounded initial and substring ancestor queries. Both reject remote database targets. Run `npx tsx scripts/perf/state-correctness.mts` outside timed sweeps to verify browser history, expired view state and a real worker-generated PDF.

### Sources library and details

Sources was added upstream after the nine-journey baseline was frozen. Keep that fixture unchanged until both nine-journey sweeps finish. Then apply `seed-sources.sql` only to the disposable database: it adds 500 synthetic sources, 10,000 links and 64 documents. The separate Sources comparison uses upstream `4168cc9` as its before application and the final implementation as its after application.

`python3 scripts/perf/sources-profile.py --compare --output /private/output/source-sql.json` starts its own disposable PostgreSQL cluster, applies tracked migrations and seeds both fixtures. It records 30 randomized nested-query EXPLAIN samples per role/read/variant, plus exact JSON comparisons. The original function body comes from migration `202609142002`; the optimized body includes `202609149002/003`. The default `--jit off` matches verified production configuration for both arms; `--jit on` reproduces the earlier compiler diagnostic and honors the optimized function's local override. GitHub verification runs this matched comparison on PostgreSQL 16; its absolute times should not be compared with local PostgreSQL 17 measurements or other runner experiments.

For browser comparison, create a local-only `get_tree_source_library_before` alias from the original migration body. Run the before production build on port 3002 with `PERF_APP_PORT=3002 PERF_SOURCE_BEFORE=1 PERF_ARCHIVE_FIXTURE=1`, and the after production build on port 3001. Start the compression proxy with `PERF_COMPARE_BEFORE_PORT=3002`. `PERF_JOURNEYS=scripts/perf/sources-journeys.json npm run perf:journeys` randomizes both variants in a single sequential sweep. The fixture header selects the application; the before preload selects the original RPC. No application routes or hosted settings use these switches. Validate both variants/profiles with `PERF_SMOKE=1` first. Split the result by its `variant` field before summarizing; retain identical journey/step names and every sample.

Run `npx tsx scripts/perf/sources-correctness.mts` after seeding, outside measured sweeps. It checks source search drafts and nested scroll across history, expired failed refresh, authorized original images and thumbnail failures. It makes no saves and requests only loopback fixture services.

Sources list/detail results use the scoped session query cache. Lists retain three linked names and omit linked-person citations that cards do not display; details retain their paginated citations. Successful source changes invalidate source queries across tabs using metadata-only events. Document previews authorize the exact scan row and current access scope before reading the server thumbnail cache. Originals remain available on demand.

### Interrupted local runs

Keep the Mac awake with its lid open throughout measured runs. A temporary
`caffeinate -i` process prevents idle sleep but does not override lid closure.
If operating-system logs establish a host suspension, preserve the original raw
run (including failures), identify the entire affected profile/block, and rerun
that block with `PERF_PROFILES=desktop PERF_BLOCKS=9` (example). The randomization
seed still advances through skipped blocks, so ordering remains reproducible.
Never use this option to discard a slow or failing application sample. Combine
only documented host-interrupted replacements; verify that the final dataset has
thirty complete repetitions for every journey/profile/state, and publish the
interrupted raw run and replacement alongside it. `selectedBlocks` and per-visit
wall-clock timestamps record recovery provenance.

Health observations also reject any gap over 120 seconds between samples (including the window boundaries). A sleeping host cannot produce a passing sixty-minute gate by merely resuming later.

### Unattended CI comparison

`Isolated browser performance` uses separate disposable standard GitHub runners
for main desktop, main mobile, and Sources. Each before/after pair stays on the
same runner; no timing sample is compared across hosts. Dispatch it manually, or add the
`performance-benchmark` label to an internal PR. It does not run on every push,
uses no deployment credentials, and cannot modify a hosted database. Its
`smoke_only` input checks setup, browser state, PDF/original-document behavior,
and both desktop/mobile selector sets without accepted timing samples.

The controller is `apps/web/scripts/perf/compare.py --output OUTPUT_DIRECTORY`.
Its `--suite all|main|sources` and `--profiles desktop,mobile` options partition
independent comparisons without overlapping sweeps on a runner. It builds frozen
revisions 6dbcaa7 and 4168cc9 with the implementation's pinned dependencies and
runs thirty complete before/after blocks per selected profile sequentially.
Sources uses a separate fixture (or is added after both main sweeps when running
the default `all` suite). Each phase verifies sample
counts and fails on required-content errors or a warm-tree regression. The
artifact contains compressed raw JSON, summaries, correctness results, logs,
exact commits, and runner platform. No fixture sessions or worktrees are
uploaded. Browser timings must be compared within this matched runner; local
Mac timings are diagnostic and are not mixed into its percentiles.

For unattended health windows, dispatch `Database health` with `release_observation=true`. It uses the existing CI database connection, read-only transactions, unchanged five-second query timeout, and sixty minutes of server-timestamped counter/capacity samples. Download `release-health-observation`, require `observationPassed`, and separately audit Supabase ERROR/FATAL logs over its exact `startedAt`–`endedAt` range. `logAuditRequired` stays true in the raw observation; counter success alone is not a release pass. No new credential or permission is added.

Use `PERF_SMOKE_EXPIRE=1 PERF_SMOKE=1` to exercise all four states, including real expiration, without accepted timing samples. Visible-image readiness considers the current viewport after scroll restoration; off-screen native lazy images are not primary visible content. The independent Sources comparison can be dispatched with `sources_only=true`.


### Continuing local measurements after laptop sleep

The comparison controller keeps the disposable fixture and production app builds running when a browser process reports a recorded clock/scheduling interruption. It preserves the original fragment and log, validates all samples, then runs only missing complete randomized blocks in a new browser process, including its normal warm-up. It never substitutes faster samples or retries around an HTTP, page or journey failure. Setup correctness and smoke checks restart in full after a sleep-only interruption. Thirteen recovery tests verify complete-block retention, whole partial-block repetition, contract checks and immediate stop on real failures. A machine restart still uses the explicit `--resume-*` original-fragment options. Database health acceptance continues to require a separate uninterrupted 60-minute observation.

Run `npx tsx scripts/perf/cache-upgrade-correctness.mts` from `apps/web` to verify release transitions with a previous-version tab still open. It uses the actual cache module, real Chromium IndexedDB, a disposable localhost origin and synthetic data. A blocked optional cache must yield server fallback immediately; after the old tab closes caching must recover and another database upgrade must not be blocked. This check is included in the comparison controller.


## Scalar snapshot SQL comparison

Start a fresh disposable environment using the commands above. From `apps/web`,
run the following once before any browser sweep:

```bash
python3 scripts/perf/snapshot-review.py --output /tmp/familytree-snapshot-review.json
```

This expands only that disposable SQL fixture to 1,381 places and 22,093 relations,
including 4,600 partners with ended relationships. It compares the captured SQL
scalar expressions with their direct PL/pgSQL returns, using 30 randomized samples
per arm and role, JIT off and 2,184 KiB work memory. It records ordered output
equivalence, plans and temporary blocks as well as p50/p95 execution times. These
are SQL timings, not browser timings. Interrupted/failed files remain evidence.
Stop this expanded fixture and start a clean ordinary fixture before measuring
browser journeys; do not silently change the frozen browser dataset.

The native `test-records-db.py` suite includes the deterministic concurrent-commit
snapshot regression. It holds a test-only advisory lock inside the payload read,
commits an edit from another connection, and verifies that version and payload
still belong to one snapshot. This test hook runs only in the disposable cluster.

The scalar-return migration `202609260001` is a separate follow-up to the seven
September 23 migrations. Never reapply those seven migrations. Before applying
this follow-up, verify its ledger absence and exact function definitions/grants;
its guard rejects any unexpected original body or configuration. Keep the existing
production timeout and authorization settings unchanged. A successful local SQL
comparison is not proof that a hosted timeout has been resolved; complete normal
smoke and the required fresh health observation/audit.
