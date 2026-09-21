# Performance results

Release status: implementation and local SQL verification complete; final browser measurements, integrated tests and remote rollout remain in progress. No performance migration has been applied remotely by this task.

## SQL execution

Native PostgreSQL 17, 13,307 synthetic people; dedicated authenticated owner/editor/viewer identities. Each cell is median / nearest-rank p95 in milliseconds from 30 randomized repetitions after warm-up. These are SQL execution timings, excluding HTTP, browser rendering and hosted network latency. The current before/after runs use the same fixture schema and host; the initial historical SQL run had a different host-load profile and is retained separately.

| Role | Read | Before p50 / p95 | After p50 / p95 |
|---|---|---:|---:|
| owner | version | 9.396 / 10.525 | 1.774 / 2.054 |
| owner | graph | 88.987 / 94.496 | 89.039 / 93.027 |
| owner | print | 43.307 / 47.124 | 43.477 / 46.786 |
| owner | members | 1.919 / 2.188 | 1.925 / 2.186 |
| owner | person-page | full graph above | 4.500 / 5.236 |
| editor | version | 9.622 / 10.747 | 1.817 / 2.004 |
| editor | graph | 88.264 / 92.222 | 88.922 / 92.209 |
| editor | print | 44.018 / 49.733 | 43.809 / 48.428 |
| editor | members | 1.924 / 2.219 | 1.914 / 2.460 |
| editor | person-page | full graph above | 4.700 / 5.299 |
| viewer | version | 9.479 / 10.853 | 1.785 / 1.995 |
| viewer | graph | 88.704 / 92.945 | 88.755 / 93.382 |
| viewer | print | 44.214 / 48.627 | 43.523 / 45.303 |
| viewer | members | 1.946 / 2.323 | 1.902 / 2.200 |
| viewer | person-page | full graph above | 4.678 / 5.104 |

Version lookups drop from about 10.5–10.9 ms p95 to about 2 ms. This initial revision comparison left graph and print SQL within measurement variation. A later matched conditional-place comparison is recorded below; no performance change is remotely deployed yet. Person pages use a projection of the person and direct relatives (at most 5.299 ms p95 in this fixture), retaining caller-owned RLS and the original field/visibility semantics. The editing context is fetched separately on demand.

The experimental visible-people materialization improved execution only 10–11% and failed equivalence for schema-permitted cross-tree relationship endpoints in every role. It was rejected. Existing bounded Photos, Records counts, Changes, member activity and Inbox plans met the 150 ms SQL budget; no additional index was justified. Sparse inbox/records rows and highly compressible synthetic photo data limit extrapolation to richer archives.

## Conditional place lookups and Research bootstrap

A second graph experiment retained the original relation semantics and replaced two unconditional place joins with unique scalar lookups inside the partner-only CASE expressions. Thirty randomized samples per role/arm gave original versus optimized p50/p95: owner 112.868/116.830 → 59.751/62.995 ms; editor 112.011/116.032 → 59.690/63.206 ms; viewer 111.321/116.400 → 60.159/62.578 ms. These are matched measurements within this experiment, not a direct comparison with the earlier host-load profile. All twelve complete JSON comparisons passed across roles, hidden inclusion and cross-tree endpoints/places. Migration 202609141003 changes no write path, index, RLS, timeout or recovery function. Samples and plans: `performance/sql-conditional-places.json`.

Branch discovery previously blocked the Records bootstrap on a full genealogy load to return thirty ancestor choices. The replacement selects only id, name and birth date for thirty visible deceased people through the current caller’s RLS. Initial picker p95 is ≤0.113 ms; substring search p95 ≤7.830 ms, thirty samples per role/read (`performance/sql-research-picker.json`). Branch cards and settings now share one authorized GET, mounted tab returns reuse the loaded view for thirty seconds, and expired checks retain local review choices. Changed remote versions require explicit refresh; writes are never replayed.

## Write overhead investigation

The final warmed-session test used separate identical local databases, 30 samples per arm, rolled-back edits, and no per-sample DDL. Single-row baseline p50/p95: 0.435/0.547 ms; revision triggers: 0.495/0.590 ms. The median increase is 0.060 ms (+13.8%); the p95 increase is 7.9%. This was investigated: static transition plans and an UPDATE fast path removed repeated conflict-insert overhead, leaving the mandatory transactional counter update. The relative median exceeds 10% because the original write is under half a millisecond; it remains an explicit measured tradeoff.

For 500-row statements, baseline p50/p95 was 96.676/116.197 ms; with revisions 96.847/119.753 ms (+0.18% median, +3.1% p95). A statement increments each affected tree once. Four workers completed 120 multi-tree edits without deadlocks or lost increments. All recovery conflict HTTP tests still return one PT409 response.

Machine-readable timing samples and representative query plans are in `performance/sql-baseline-current.json`, `sql-after.json`, `sql-review.json`, and `sql-writes-session-final.json`. All data and query constants are synthetic. Every timing is retained; full plans are the nearest-p95 representative per role/query/arm.

## Browser journeys and remaining gates

The final baseline is `6dbcaa7`, including person pages/sharing, Polish, source documents, membership controls and the new Branch discovery page. The after build includes these plus the later `f52c7cf` navigation grouping and family-story/research separation. The baseline remains frozen; the extra source read is bounded and independent reads are parallelized after visibility authorization. Results are pending the full repeated sweep; passing smoke tests are not presented as percentile evidence.

The harness checks hydrated controls, decoded photos, populated evidence/review content and updated print navigation. Click feedback, usable content, optional PDF completion, real LCP, long tasks, interaction duration, compressed bytes, request counts and server stages are separate measurements. Automatic AI generation intentionally fails against a local fixture so chart usability does not depend on a paid external service. The local Redis adapter executes real limiter Lua; archive responses are synthetic.

Open acceptance gates: final browser budgets/sample counts; warm-tree regression threshold; complete integrated TypeScript/lint/Vitest/build checks; additive migration backfill/permission verification; staging smoke plus 60-minute database health window; same-commit production promotion plus 60-minute health window. Any final missed budget must remain named here with its cause and next action.

Integration follow-up: live ledger 202609142001 adds research notes. Its stale-edit exception used 40001; additive correction 202609149001 restores the recovery’s PT409 behavior, with both old/new application conflict codes accepted during rollout. New local HTTP regression requires one response and no surviving operation row. Current completed application CI (`57fe076`, Actions 34866480911): 208 files passed, one skipped; 2,207 tests passed, eight skipped. Latest integration verification is pending.

Navigation comparison caveat: later upstream navigation removes the Photos submenu and makes Photos a direct destination. The after manifest omits that obsolete menu-opening step; the gallery/pagination/detail comparisons remain. Insights and other secondary destinations now open through More. These UI differences are included in actual click-to-usable timings, not hidden as selector failures.


## Added Sources library

Sources was added after the nine-journey baseline was frozen. Its separate before application is `4168cc9`. The fixture has 500 synthetic sources, 10,000 person links and 64 documents alongside the 13,307-person tree. Browser results remain pending. The implementation adds scoped list/detail reuse, retained search drafts, client navigation, compact card metadata, authorized sized previews and originals on demand.

The authoritative SQL comparison uses production's verified JIT-off setting in both arms. Production is PostgreSQL 17.6 with no database/role JIT override (`performance/database-jit-settings.json`). The matched isolated PostgreSQL 16 run at `399e6db` (Actions 34875896543) retains 900 randomized samples and 15 passing complete JSON comparisons in `performance/sql-sources-production-setting.json.gz`.

| Read | Original median across roles (ms) | Optimized median across roles (ms) | Worst optimized p95 (ms) |
|---|---:|---:|---:|
| Initial library | 207.985–220.236 | 26.010–33.015 | 35.140 |
| Next page | 208.912–220.131 | 25.815–32.708 | 35.846 |
| Documents | 207.868–219.661 | 25.542–32.362 | 35.195 |
| Relative-name search | 87.357–92.606 | 16.868–17.620 | 18.346 |
| Linked-relative details | 8.077–8.540 | 4.036–4.350 | 4.660 |

Each percentile has 30 samples per role/read/arm. Original list readings vary substantially: initial-list p95 is 1,406.883–1,463.742 ms. Every sample remains included; the median improvement alone is 85–87%, so acceptance does not depend on the high original tail. All optimized reads meet the 150 ms SQL budget. These are matched runner measurements, not deployed HTTP timings or comparisons between different machines.

Migration `202609149002` reuses the already-authorized tree visibility decision instead of looking up each linked person again. Migration `202609149003` resolves matching relatives once and joins their source links. Both retain caller-owned RLS, hidden-person rules, ordering, pagination and complete output. Neither changes an index, write path or timeout. They are accepted but not remotely applied.

Earlier Linux-runner diagnostics had JIT enabled and exposed hundreds of milliseconds of compilation overhead in this bounded read. The function therefore also disables JIT locally and restores the caller setting on return, verified by the native SQL suite. Production already disables JIT, so its measured gain comes from the query rewrites. Diagnostic samples/plans remain in `performance/sql-source-visibility.json.gz` and `performance/sql-source-jit-diagnostic.json.gz`; their absolute timings are not the primary deployment comparison.

Current application CI passes TypeScript, lint and 2,234 tests (eight skipped; 214 files passed, one skipped). The real PostgreSQL/PostgREST suite passes migration, authorization, equivalence, rollback, concurrent-edit and all eight single-response conflict checks. Sources browser correctness, final build and release gates remain open.

## Pre-release health observation

September 14, 17:12:44–18:12:45 UTC: the full 60-minute read-only window passed with no ERROR/FATAL events, no missing samples and no database stop condition. Seven rollback-counter increments had no associated database errors. The previous window contained a tree-payload timeout at 16:27 UTC and was not accepted. Full sanitized samples are in `performance/health-pre-release.json`. This is the pre-release gate; staging and production observations still remain, and no performance migration or application deployment has been applied by this task.

## September 21 browser verification

Local Chromium 153 correctness checks pass for tree focal selection/zoom/viewport after Back, retained unsent Insights input and nested scroll after Forward, expired refresh retaining that state, and a real PDF worker/download while presentation controls remain responsive. This found and fixed URL focal restoration (`fb1efd8`) and focus-induced scroll capture (`aaf1953`). Sources checks pass for authorized original-image navigation, retained search/scroll, failed-refresh content retention with retry, and failed-thumbnail fallback with working details/relative/original navigation. These are correctness checks, not latency percentiles; their synthetic results are committed as `state-correctness-sept21.json` and `sources-correctness-sept21.json`.

The local baseline timing run was interrupted by macOS clamshell sleep at 09:49–10:03 UTC. Its incomplete raw samples remain in `journeys-baseline-sept21-interrupted.json.gz` as diagnostic evidence and are excluded in full from acceptance. All before/after and Sources timings are being rerun on one isolated CI runner (Actions 35590070267 at `e46788b`). No laptop timings will be mixed into that comparison.

Two September 21 health windows were not accepted: the first was interrupted by host sleep; the second recorded 13 existing PostgREST timeouts (10 tree payload, two Sources and one other) before any performance deployment. Both incomplete observations are retained. A fresh read-only observation began at 10:33:47 UTC. No performance migration has been applied remotely.

The expanded local navigation smoke found a centering race: rapid relative changes could fit against the previous worker layout, then an old tween moved the new canvas into empty space. Commit `e1c71fd` associates each worker/fallback result with its input identity, waits for the matching layout before centering, and cancels obsolete centering during refresh. Both complete desktop/mobile smoke profiles now pass with zero journey failures; all 98 tree tests and a fresh production build pass. The correctness harness also verifies the rapid-relative sequence alongside its earlier state/PDF checks. Failed and passing smoke JSON files are both retained.

The initial CI browser run 35590070267 was cancelled after that local failure, without accepted results. The replacement run is 35590822125 at `9482129`, with independent main-desktop, main-mobile and Sources jobs; each comparison runs its before and after arms on the same host. This avoids exceeding the CI job duration while preserving sequential measured work within each matched comparison. Integrated verification 35590197163 passed TypeScript, lint, 2,237 tests (eight skipped), native database checks and Sources SQL; verification of the final layout fix is running in 35590824373.

## First completed desktop comparison

Actions 35590822125 (`9482129`, Chromium 153, Linux x86_64) completed 1,080 before and 1,080 after visits with 30 samples per journey/state and no required-content journey failures. The same runner measured both arms. Warm tree transition p95 improves 993.878→525.209 ms; within-30-second revisit improves 978.996→515.991 ms. Neither crosses the regression stop threshold, but both miss the 300 ms target. Ordinary interaction p95 stays at or below 96 ms across all nine desktop journeys. Raw samples, summary and runner provenance are retained as `ci-desktop-*.json.gz`.

The run records 120 expected synthetic AI-briefing HTTP 500 responses, plus one unexpected browser page error during a cold print visit. The original harness did not retain that error's message outside smoke mode. Print correctness/download passed, but the error remains an open investigation; a diagnostic print run now records full browser error details. It is not reported as an error-free result.

Many 300 ms targets remain unmet: document reloads still incur authorization/rendering, current evidence/approval reads remain fresh, and some tree layout transitions exceed the target. Desktop cold Research entry is 1,524 ms, Insights 2,446 ms, Photos 2,482 ms and tree transition 1,520 ms. All per-step failures remain explicit in the machine-readable summary; mobile and Sources results must be evaluated before release.

The first Sources timing job completed 480 visits with 32 failed readiness checks. Local reproduction showed the viewport had correctly restored near the bottom of the library, while the test waited for an off-screen lazy image at the top. The revised harness checks decoded images in the visible viewport and re-resolves nodes after refresh; all four mobile visit states now pass. The failed raw run is retained as `ci-sources-diagnostic-journeys-sources.json.gz`; the complete matched Sources comparison is rerunning in Actions 35610818049 at `ea73af5`. No failed sample is silently dropped.

Laptop suspension invalidated the local health observation despite its eventual error-log query returning no errors. Its complete record is retained as `health-sept21-host-suspended.json`. The existing database-health workflow now supports a continuous sixty-minute observation using its existing read-only backup connection (Actions 35610456028). Counter/capacity completion still requires a separate Supabase ERROR/FATAL log audit over the exact server-timestamp window. No performance migration or release has been applied.

The local print diagnostic completed 120 visits (30 per state) with zero browser errors, failed journeys or failed downloads; samples are in `print-local-diagnostic-sept21.json.gz` and are diagnostic only. A Linux desktop/mobile reproduction with full browser error messages is running in Actions 35612195578. The corrected Sources comparison is Actions 35611076171; queued run 35610818049 was cancelled without samples. The continuous health observation is Actions 35611121109; initial run 35610456028 was cancelled to separate its concurrency group from the existing scheduled checks. These cancellations are infrastructure changes and contribute no acceptance results.

### Browser fixture JIT correction

The browser controller inherited PostgreSQL's default JIT setting, unlike the production-aligned SQL profiling harness. Its original Sources RPC alias therefore did not explicitly inherit production's JIT-off setting. Commit `4669e2e` disables JIT at disposable server startup for every pooled connection and records/asserts `databaseJit: off` before measurements. All earlier Linux browser timing artifacts, including the completed desktop comparison above, are diagnostic only and do not establish production-aligned acceptance. Their numerical results remain preserved.

The incomplete main-mobile run 35590822125 and corrected-image Sources run 35611076171 were cancelled after finding this setup discrepancy. Actions 35614065081 reruns all three matched comparisons with JIT off in both arms. The isolated print run 35612195578 remains useful for reproducing the earlier runtime error, not for latency comparison. Production-setting SQL results remain valid and unchanged.

The isolated Linux print diagnostic (Actions 35612195578, `20b8a67`) passed all 240 visits: 30 per desktop/mobile/state, zero browser errors, zero failed journeys and successful downloads. Combined with the 120 clean local visits, the earlier single print page error did not reproduce in 360 further diagnostic visits. Its cause is unclassified because the original run omitted the error text; it is not claimed fixed. Full browser error messages are now retained, and the production-setting comparison will provide the final current error accounting. Linux diagnostic raw data, log and provenance are retained as `ci-print-*.gz`; these are not production-setting timing acceptance.

## Current pre-release health gate

Actions 35611121109 observed September 21, 14:17:16–15:17:16 UTC for 3,600.010 seconds. All 66 samples succeeded; maximum sample gap was 56.255 seconds, rollback counter stayed at 401019146, and connection pressure remained below the threshold. The separate Supabase log audit, performed after the observation completed, found no ERROR/FATAL entries in the enclosing 14:17:16–15:17:17 UTC interval. Both counter observation and log audit passed. Exact records are `health-ci-pre-release-sept21.json` and `health-ci-pre-release-sept21-log-audit.json`. Staging and production observations remain separate required gates.
