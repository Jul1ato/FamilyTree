# Performance results

**Latest checkpoint (September 26):** Production remains on `a2cf189` after the September 24 follow-up rollback; its actual alias was verified again on September 26. PR41 (`c01333f`) merged and reached production, but its smoke check caught a full-tree snapshot HTTP 500 / PostgreSQL statement timeout. It was rolled back to the preceding production build. The failed observation is retained and is not a passing release gate. The Records read optimization is on main and staging, but is not currently on the production alias. A guarded scalar-return database follow-up is locally validated below and has **not yet been applied to the hosted database**. Fresh release checks and the final main-page browser comparisons remain open.

The original September 23 performance release (`2b9d613`) and contributor guide (PR40) remain included in `a2cf189`. Its accepted health observation is historical evidence for that original release, not approval of this follow-up. All seven original reviewed migrations are already applied and verified; never replay them. Later dated checkpoints supersede earlier release-preparation notes in this report.

The user-expanded scope includes person detail pages, Research / Branch discovery and Sources list/detail. The original dirty checkout remains untouched. Work is in the durable `familytree-instant-release` worktree on `codex/instant-release-continuation`, originally pushed to `codex/instant-navigation`; current follow-up branch is `codex/snapshot-performance-followup`.

## Verification and release gates

- **Application:** Actions 35590824373 passes the integrated application/database suite. September 22 local verification after Sources query navigation passes TypeScript, lint and 2,239 tests (eight skipped). The streamed-page hydration fix subsequently passes a clean ordinary production build, TypeScript, lint (seven existing warnings), the deterministic browser regression and all six state/PDF checks. Diagnostic dependency modifications and generated webpack cache were removed before this build.
- **Database:** native SQL/RLS, result equivalence, transactional rollback, 120 concurrent multi-tree edits and all eight single-response PT409 HTTP checks pass. The first CI attempt exceeded disposable PostgREST startup readiness after SQL checks passed; the unchanged rerun passed. No application timeout was raised.
- **Browser correctness:** desktop/mobile smoke passes all nine journeys. Six state/PDF checks cover rapid relative navigation, Back/Forward focal selection, viewport/zoom, unsent input, nested scroll, expired refresh and a real PDF download with responsive controls. Four Sources checks cover original-image navigation, retained search/scroll, failed refresh and failed thumbnails. Expired mobile Sources readiness also passes after correcting the harness to inspect visible images.
- **Health:** Earlier complete pre-release observations are retained. The final post-production observation passed September 23, 10:18:22–11:18:22 UTC: 66 samples, maximum gap 56.10 seconds, no counter reset or rollback increase, no connection pressure; the exact-window ERROR/FATAL audit returned no entries. Laptop sleep began afterward, at 11:20:40, and does not overlap this accepted window.
- **Still required:** complete the final matched main-page desktop/mobile measurements and document their results and remaining absolute misses. Those release gates completed for the September 23 application. The subsequent follow-up failed production smoke and needs a new accepted release window.

## Browser measurement contract and status

The nine-journey before build is frozen at `6dbcaa7`; the after build also incorporates subsequent upstream navigation grouping, family-story/research separation and Sources. Sources has its own matched before build at `4168cc9`, because it did not exist at the earlier baseline. Each before/after comparison uses one isolated runner. Desktop, mobile and Sources have separate jobs; samples are never combined across hosts.

The fixture contains 13,307 synthetic people, real PostgreSQL/RLS and Redis limiter execution, a local production build, compressed transport and synthetic archive responses. The Sources fixture adds 500 sources, 10,000 person links and 64 documents. Chromium 153 uses desktop 1440×1000 or mobile 390×844 with 4× CPU slowdown, 150 ms network latency, 1.6 Mbps download and 750 Kbps upload. Every journey/profile/cache-state requires 30 randomized repetitions and a real 31-second expiry. Production JIT is off; the final browser fixture asserts the same setting before opening pooled connections.

Readiness requires actual content, hydrated controls and decoded images intersecting the viewport. Feedback, usable content, revalidation and optional PDF completion are separate. Real LCP, long tasks, interaction duration, compressed bytes, requests and HTTP Server-Timing are retained; HTTP transport is not presented as SQL execution. Automatic AI briefing deliberately returns a synthetic HTTP 500, proving charts remain usable without paid generation.

Budgets remain 100 ms feedback, 300 ms warm usable content, 1.5 s desktop cold, 2.5 s mobile cold and 200 ms ordinary interactions. Final misses must identify the journey, measurement, cause and next action. A warm-tree regression over `max(10%, 50 ms)` stops release. No numeric browser budget is claimed passed from smoke tests or SQL timings alone.

Earlier Linux timing runs inherited PostgreSQL's default JIT setting; all their timings are diagnostic, including the completed 1,080-before/1,080-after desktop run. That diagnostic found no tree regression but did miss several absolute budgets. Laptop-suspended and failed-readiness runs are also excluded in full, with raw evidence retained. A single print page error in the first Linux run lacked its error text; 120 local and 240 Linux diagnostic print visits subsequently completed with zero errors or failed downloads. Its cause remains unclassified, not claimed fixed. The final harness always retains page-error stacks.

The detailed interruption, harness-correction and diagnostic history is preserved in [verification-history-sept21.md](performance/verification-history-sept21.md). Completed production-setting results are below; the failed mobile baseline cannot establish a before/after comparison.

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

## Added Sources library

Sources was added after the nine-journey baseline was frozen. Its separate before application is `4168cc9`. The fixture has 500 synthetic sources, 10,000 person links and 64 documents alongside the 13,307-person tree. The first production-setting browser comparison completed in Actions 35614065081. A measured query-navigation follow-up is being verified separately. The implementation adds scoped list/detail reuse, retained search drafts, client navigation, compact card metadata, authorized sized previews and originals on demand.

The authoritative SQL comparison uses production's verified JIT-off setting in both arms. Production is PostgreSQL 17.6 with no database/role JIT override (`performance/database-jit-settings.json`). The matched isolated PostgreSQL 16 run at `399e6db` (Actions 34875896543) retains 900 randomized samples and 15 passing complete JSON comparisons in `performance/sql-sources-production-setting.json.gz`.

| Read | Original median across roles (ms) | Optimized median across roles (ms) | Worst optimized p95 (ms) |
|---|---:|---:|---:|
| Initial library | 207.985–220.236 | 26.010–33.015 | 35.140 |
| Next page | 208.912–220.131 | 25.815–32.708 | 35.846 |
| Documents | 207.868–219.661 | 25.542–32.362 | 35.195 |
| Relative-name search | 87.357–92.606 | 16.868–17.620 | 18.346 |
| Linked-relative details | 8.077–8.540 | 4.036–4.350 | 4.660 |

Each percentile has 30 samples per role/read/arm. Original list readings vary substantially: initial-list p95 is 1,406.883–1,463.742 ms. Every sample remains included; the median improvement alone is 85–87%, so acceptance does not depend on the high original tail. All optimized reads meet the 150 ms SQL budget. These are matched runner measurements, not deployed HTTP timings or comparisons between different machines.

Migration `202609149002` reuses the already-authorized tree visibility decision instead of looking up each linked person again. Migration `202609149003` resolves matching relatives once and joins their source links. Both retain caller-owned RLS, hidden-person rules, ordering, pagination and complete output. Neither changes an index, write path or timeout. They were accepted at this checkpoint and were subsequently applied and verified on September 23.

Earlier Linux-runner diagnostics had JIT enabled and exposed hundreds of milliseconds of compilation overhead in this bounded read. The function therefore also disables JIT locally and restores the caller setting on return, verified by the native SQL suite. Production already disables JIT, so its measured gain comes from the query rewrites. Diagnostic samples/plans remain in `performance/sql-source-visibility.json.gz` and `performance/sql-source-jit-diagnostic.json.gz`; their absolute timings are not the primary deployment comparison.

## Historical September 21 pre-release health gate

[Actions 35611121109](https://github.com/Jul1ato/FamilyTree/actions/runs/35611121109) observed September 21, 14:17:16–15:17:16 UTC for 3,600.010 seconds. All 66 samples succeeded; maximum gap was 56.255 seconds, rollback counter stayed at 401019146 and connection pressure remained below the threshold. A separate Supabase log audit found no ERROR/FATAL entries in the enclosing 14:17:16–15:17:17 UTC interval. Records: `performance/health-ci-pre-release-sept21.json` and `performance/health-ci-pre-release-sept21-log-audit.json`.

Earlier failed/interrupted windows remain retained. One recorded 13 existing production timeouts before any performance deployment; a later uninterrupted full window is the accepted gate. Staging and production still require their own observations and exact-window log audits.

## Historical September 21 migration and deployment preflight

At the latest September 21 preflight, main and staging are `4168cc9`; production is its old CI author-amended copy `59d1c99` on deployment `dpl_D55cyfGknyFqJ9mEeSTuiLpHqESa`. Vercel authentication works. These must be re-resolved immediately before release.

At that historical preflight, these seven reviewed migration versions were unapplied (all subsequently applied on September 23): `202609141000`, `202609141001`, `202609141002`, `202609141003`, `202609149001`, `202609149002`, `202609149003`. Existing source/story/library migrations must not be replayed. Reconcile the ledger before retrying an uncertain migration response. Verify revision backfill, RLS, grants, triggers, snapshot functions and PT409 after application.

Staging shares production's database. Only additive reviewed migrations may be applied there; no hosted seed or repeated benchmark is permitted. Deploy a clean merged commit with `scripts/deploy-test.sh`, then promote that exact commit with `scripts/promote-prod.sh` after staging smoke and health pass. Retain additive schema and the recovery's PT409 correction if the application must roll back.

## Sources browser results and measured follow-up

The Sources job in Actions 35614065081 (`4669e2e`, JIT off in both arms) completed all 480 visits: 30 per arm/profile/cache state, zero journey failures, zero HTTP errors and zero browser page errors. All four Sources correctness checks passed. Raw data, summary and provenance are retained as `performance/ci-sources-initial-production-*.json.gz`.

| Sources step | Desktop before → after p95 | Mobile before → after p95 |
|---|---:|---:|
| Cold library entry | 2,511.8 → 790.6 ms | 3,857.8 → 3,142.3 ms |
| Within-30-second entry | 74.5 → 28.1 ms | 146.7 → 59.0 ms |
| Within-30-second next page | 1,582.9 → 117.2 ms | 2,400.0 → 449.1 ms |
| Within-30-second details | 895.5 → 112.8 ms | 574.0 → 374.4 ms |
| Within-30-second search results | 666.1 → 113.7 ms | 962.6 → 356.3 ms |

Desktop cold and within-30-second steps all meet their usable-content targets. Desktop warm document entry (513.5 ms), warm pagination (449.3 ms) and expired pagination (383.5 ms) remain above 300 ms. Mobile cold entry exceeds 2.5 seconds; most mobile warm/expired actions and seven of nine within-30-second steps exceed 300 ms. Several mobile feedback timings also exceed 100 ms. Ordinary event-duration p95 is 48 ms desktop and 40 ms mobile, meeting the 200 ms interaction target. The complete summary lists every group, budget and milestone.

Whole-journey cold compressed bytes/requests p95 fall from 1,217,729/231 to 478,527/68 on desktop and 599,000/89 to 386,604/42 on mobile. Within-30-second totals fall from 504,360/148 to 16,335/7 desktop and 198,136/55 to 7,112/7 mobile. These totals cover the whole journey, not only entry. Sources Supabase HTTP stage p95 is 128.2 ms desktop and 94.3 ms mobile; it includes transport and is separate from SQL execution.

Inspection of the measured mobile misses found that query-only filters and pagination still used full Next router navigation even when client data was fresh. The follow-up updates query state through Next's supported native-history integration and reads live search parameters, preserving normal navigation for different pages, modified clicks and other trees. Server data requests remain authorized; cache policy is unchanged. New tests cover query history, stale server props and cached Back navigation, with a real-browser assertion that query pagination/Back/Forward make no server-shell requests and retain the unsent search. A fresh matched Sources comparison is required before accepting this follow-up. Cold mobile entry and separate detail-page navigation still need profiling if they remain over budget.

## Completed production-setting desktop comparison

Actions 35614065081 (`4669e2e`) completed 1,080 before and 1,080 after desktop visits with JIT off, 30 samples per group and zero required-content failures. All 46 cold steps meet 1.5 seconds; 38/46 within-30-second steps meet 300 ms. Warm tree p95 is 1,198.0→432.7 ms; within-30-second tree 449.2→464.1 ms; expired tree 497.7→482.9 ms. No cached tree state crosses the regression threshold, but all three remain above 300 ms. Ordinary interaction p95 is at most 80 ms. Full results are `performance/ci-desktop-production-*.gz`.

The run includes 120 expected synthetic briefing HTTP 500 responses and **one React hydration mismatch (error #418)** during a cold Photos journey starting at the tree (block 10, 15:52:32 UTC). Required content still loaded, but this error is an open investigation; the full stack is retained in `ci-desktop-production-journeys-after.log.gz`. It is not an error-free release result. The September 22 hydration follow-up below addresses the reproduced host replay failure; final real-page measurements still need to be rerun.

### Verification infrastructure interruption

After the Sources-only query-navigation follow-up `ce41545`, GitHub refused new jobs before any steps ran, citing failed recent payments or a spending limit. Runs 35625472722 (Security), 35625486002 (Sources) and 35625490880 (integrated verification) are infrastructure failures, not code-test failures. No billing settings were changed. The Mac subsequently recharged, and local full verification passed on September 22 as recorded above. Fresh matched timing comparisons remain required. Work is being preserved on the PR branch. No migration or release had occurred at that checkpoint; subsequent release history follows below.


## September 22 hydration regression and verification

The cold-page React #418 error reproduced locally on print entry. Temporary React diagnostics found the hydration cursor already inside the scroll container while React tried to claim that container again. Moving scroll bookkeeping into a separate controller did not fix it and was reverted. Extra instrumentation then completed 600 visits without reproducing the race; that run does not establish a fix.

A deterministic browser reproduction using Next 15.5.25's bundled production React identified host replay when a streamed child resolves during transition hydration. The actual `SessionScrollPane` now gives streamed children a stable keyed fragment. This isolates child reconciliation from the host container without adding DOM, changing the loading UI, disabling server rendering or remounting on each URL. Thirty unprotected controls reproduce #418 and replace the server container; thirty actual fixed panes retain both server container and content without errors. Temporarily removing the fix from the actual component makes the regression check fail. Raw cases are in `performance/hydration-streamed-regression-sept22.json.gz`.

The normal production build, TypeScript, lint and all six full-page state/PDF checks pass after the fix. These include Back/Forward focal selection, zoom, unsent input, nested scroll, expired refresh and an actual worker-generated PDF. These are correctness results, not fresh latency acceptance. All five Sources correctness checks also pass in an uninterrupted rerun. The first attempt crossed macOS Clamshell Sleep at 09:06:13 UTC and resumed during a maintenance wake at 09:21:40; the intended 31-second wait exceeded the cache’s five-minute inactive retention, so that failure is retained as a sleep-interrupted test, not a 31-second failed-refresh regression. Its log is `sources-correctness-lid-sleep-failed-sept22.log.gz`; the passing rerun is `sources-correctness-hydration-fix-sept22.json.gz`. A subsequent real-page repeat and the remaining matched timing comparisons are still required.

The final mobile CI baseline completed 1,080 visits with one required-content failure: a tree JavaScript chunk received HTTP 502 from the loopback compression proxy in cold person-page/relative/Back, block 29. Its after arm never ran. All baseline samples, error log and incomplete status are retained as `performance/ci-mobile-baseline-failed-*.gz`; none are silently removed to produce a passing comparison. The fixture proxy now logs upstream error code and socket reuse, preserving the error response without retrying or increasing timeouts. The original 502 cause is not established by the old logs.

The Mac is available intermittently while the user is in class and may sleep when its lid closes. Interrupted local timing runs cannot be treated as uninterrupted acceptance evidence. GitHub account billing remains an independent infrastructure blocker; billing settings have not been changed.


The committed hydration fix is `0ea2c71`. Full local Vitest remains green (2,239 passed, eight skipped), and the repository’s dependency-audit policy passes. The subsequent desktop/mobile smoke completes all 18 visits with zero journey failures, zero page errors and no runner interruption (maximum heartbeat gap 1,002 ms). A new measurement guard records scheduling gaps over ten seconds, rejects interrupted evidence and retains raw results. Three focused tests cover ordinary expiry, lid-sleep-sized clock jumps and cleanup. The latest Sources and mobile matched timing comparisons remain required; these smoke checks do not replace them.


The first September 22 matched Sources run was stopped by lid sleep after 28 full desktop blocks and six visits in block 28. Its recorded gap is 535,334 ms, from 10:56:53.861 to 11:05:49.195 UTC. All raw samples/status are retained in `sources-sleep-interrupted-sept22*.gz`. The counter observation also stopped on a ten-minute sample gap and is retained as `health-sleep-interrupted-sept22.json.gz`; it is not an accepted health window.

Sources recovery retains every complete paired block ending before the interruption and repeats the entire partial block. Eight recovery tests cover missing/duplicate blocks, contract changes, real failures, interrupted blocks and retention of deliberately slow samples. The original evidence yields exactly 28 complete desktop blocks; desktop blocks 28/29 and all mobile blocks remain to run. Recovery checks the same host, unchanged application/measurement-engine code, browser, viewport, manifest and JIT setting. All fragments and excluded partial samples remain auditable. No recovered before/after latency result is claimed until thirty full blocks per profile are complete.


The Sources desktop recovery has completed all thirty blocks on the same Mac: 28 retained complete blocks plus freshly repeated blocks 28/29. Mobile measurements are underway. The main-page controller now supports the same strict recovery separately for its before and after arms. Ten focused recovery tests pass; the intentional synthetic briefing HTTP 500 stays recorded, and no other HTTP/page failure can be excluded as an expected briefing failure. These changes affect verification infrastructure only.


## Final Sources desktop measurements (September 22)

The same-Mac recovered desktop comparison completes 120 before and 120 after visits, thirty per cache state, with zero journey/HTTP/page failures. All 36 usable-content groups meet their respective 1.5-second cold or 300-ms cached targets; every measured feedback group meets 100 ms. Ordinary event-duration p95 is 24 ms. These numbers are local macOS/Chromium measurements, not deployed timings or a comparison against earlier Linux results.

| Sources desktop step | Before p95 | After p95 |
|---|---:|---:|
| Cold entry | 768.4 ms | 210.5 ms |
| Cold detail navigation | 866.0 ms | 115.4 ms |
| Cold pagination | 799.6 ms | 167.3 ms |
| Within-30-second entry | 32.5 ms | 31.6 ms |
| Within-30-second details | 850.0 ms | 82.5 ms |
| Within-30-second pagination | 750.1 ms | 67.7 ms |

Twenty-eight complete paired blocks come from the preserved first run; the two missing blocks were measured anew on the identical fixture/application and browser. Both arms are present in every retained block. All original samples, recovery decisions, provenance and final desktop summaries are in `sources-sleep-interrupted-sept22*.gz` and `sources-recovered-desktop-sept22-*.gz`. The latest application behavior includes Sources native query navigation and the hydration fix; later commits change recovery infrastructure/documentation only. The combined Sources job is still collecting mobile measurements, so this section closes only desktop Sources targets.


## Sources mobile comparison and first-render follow-up (September 22)

The recovered run completed all 480 before/after visits across desktop and mobile with zero journey, HTTP or page failures. Mobile ordinary event-duration p95 is 40 ms; all nine within-30-second steps meet 300 ms. However, mobile cold entry regressed from 2,295.4 to 2,708.7 ms p95, exceeding the 2.5-second budget. Warm entry, detail, pagination and Back also miss 300 ms, and expired Back/pagination narrowly miss it. This is an identified regression, not accepted final performance. Full original mobile samples, combined recovery provenance and summaries are preserved as `sources-pre-bootstrap-sept22-*.gz`.

Mobile cold detail improves from 880.6 to 463.8 ms and cold pagination from 1,495.9 to 516.6 ms. Within-30-second detail improves from 866.1 to 129.8 ms and pagination from 884.5 to 117.2 ms. The earlier desktop results remain accurate for the pre-bootstrap implementation.

The follow-up restores the first caller-authorized Sources RPC to the server page so cards and document thumbnails arrive in initial HTML. The client query cache is seeded with the actual server read timestamp, preserving expiry rather than treating an old router snapshot as fresh. Existing newer client data wins; different users, trees, source IDs and URL queries cannot seed the wrong entry. Pagination continues using native query history. Failed server reads remain retryable through the client API. Fresh matched browser measurements are required for this application change; older after blocks cannot be reused as final results.


The bootstrap follow-up `9b05acf` passes 2,257 unit/component tests (eight skipped), TypeScript, lint (seven existing warnings) and a normal production build. Its first browser correctness attempt selected both the visible search field and React's temporary hidden streaming copy. Five diagnostic reloads show exactly one visible form, one scroll pane and zero page errors; the hidden copy disappears within 300 ms. The correctness selector now explicitly selects the visible search field, without waiting longer or changing the usable-content milestone. Diagnostic DOM evidence is `source-bootstrap-dom.json.gz`. No timed result was accepted from the failed setup.

The expanded initial-request check also identified the header's eager `/trees` RSC prefetch. Three traces show it occurs during initial entry; Sources pagination itself makes exactly one API request and Back/Forward makes none. The header now disables that unrelated speculative read, consistent with the intent-only policy. Traces are retained in `source-query-diagnostic.json.gz`. The release health observation from 11:15:02.054665 to 12:15:00.807817 UTC passed with unchanged rollbacks and 20/60 connections; the exact-window PostgreSQL ERROR/FATAL audit returned no events (`health-pre-release-sept22-2*.gz`).

All six Sources browser correctness checks pass after bootstrapping and removing header prefetch, including authorized originals, search/scroll restoration, failed expired refresh, initial HTML without duplicate API reads, cached native query navigation and thumbnail fallback. The following smoke run was interrupted by laptop sleep; its raw report remains preserved, and it provides no latency acceptance. The comparison controller now resumes missing complete blocks on its still-running isolated fixture after a documented sleep interruption. It repeats setup checks in full, retains every raw fragment, and still stops on real browser/HTTP/journey errors; thirteen recovery tests pass.


## September 23 release preparation

The user confirmed direct GitHub-to-Vercel deployment and requested production rollout. Vercel project `family-tree` now links `Jul1ato/FamilyTree`, production branch `main`, root `apps/web`. The old GitHub Actions deployment workflow is removed; health, backup and other unrelated workflows are retained. The current Sources comparison continues locally, while the queued main comparison is deferred during rollout to avoid overlapping benchmark and release validation loads. Remaining full main-page benchmark results are still explicitly open.

At 09:23 UTC all seven reviewed migrations were applied sequentially, each atomically with its ledger record. The post-migration audit passes every check: complete revision backfill, protected revision writes, RLS, all 18 triggers, v2 version namespace, caller-owned Sources/person reads, snapshot grants and PT409 research conflicts. Raw migration hashes and verification results are `migration-apply-sept23.log.gz` and `release-schema-verification.json.gz`. The previously applied recovery/source/story migrations were not replayed.

Before rollout, production remains `dpl_D55cyfGknyFqJ9mEeSTuiLpHqESa`, URL `family-tree-3w7alzg4h-julians-projects-702a077c.vercel.app`, SHA `59d1c991b56d9a76a378ea3177a3cac00d1ae443`. This is the production-configured rollback target. Staging still points at `4168cc9` until the new candidate is deployed.


## Final Sources comparison — September 23

The uninterrupted same-Mac comparison contains 480 visits, thirty per arm/profile/cache state, against Sources baseline `4168cc9`. The measured after commit is `ceccf09`; its application code is unchanged in the release candidate. Both browser fragments have no clock interruption, journey failures, HTTP errors or page errors. All six Sources correctness checks and desktop/mobile smoke pass. Raw fragments, combined samples, provenance and summaries are retained as `sources-final-sept23-*.json.gz`.

| Sources entry p95 | Before | After |
|---|---:|---:|
| Desktop cold | 754.1 ms | 171.0 ms |
| Desktop warm document navigation | 750.9 ms | 140.4 ms |
| Desktop return within 30 seconds | 32.7 ms | 31.9 ms |
| Mobile cold | 2,296.8 ms | 1,958.2 ms |
| Mobile warm document navigation | 1,152.7 ms | 713.2 ms |
| Mobile return within 30 seconds | 31.1 ms | 30.2 ms |

No measured step regresses by more than `max(10%,50 ms)`. Ordinary input-event p95 is 24 ms desktop / 32 ms mobile. This closes the previous mobile cold-entry regression; it does not close every absolute latency budget. Desktop passes 31/36 usability groups and all feedback groups; mobile passes 29/36 usability groups and has four feedback misses.

Remaining desktop misses are back-to-library in warm/within-30/expired states (866–867 ms) and detail in warm/expired states (848–865 ms). Mobile misses are back-to-library in those three states (879–883 ms), warm entry (713 ms), next-page warm (501 ms), expired (318 ms) and within-30 (300.1 ms). Mobile first next-page feedback is 553 ms; cold/warm/expired detail click feedback is 212–238 ms. Cold usability targets pass on both profiles.

Sources API SQL-transport stage p95 is 25.9 ms desktop / 24.2 ms mobile, while cold mobile document entry includes the specified throttled network and CPU. The remaining navigation delays require a focused browser/RSC trace and scheduling analysis; they must not be labelled SQL execution or fixed by loosening the budgets. Further optimization is deferred during the explicitly requested release. The full final main-page matched comparison also remains outstanding; previous completed desktop evidence and all failed/interrupted runs remain preserved.

## Hosted staging checks — September 23

Normal authenticated staging access verifies the dashboard, graph, profile drawer, standalone person page, Sources list and source detail, including decoded image content. No client errors were observed in these checks. Research was disabled by the existing preview feature flag; a release-branch-only preview override now enables it for the remaining smoke check, without changing production or starting research jobs.

An early database observation recorded three PostgREST `57014` timeouts. Vercel attributes the logged failure to the **old production** Insights page (`D55cyfGknyFqJ9mEeSTuiLpHqESa`): its full graph payload read took 9,376 ms while events took 7,556 ms. The new build uses the compact statistics path. The early observation is retained and is not accepted as a clean gate. A fresh sixty-minute observation is in progress; exact-window ERROR/FATAL review is still required.


## Returning-user cache upgrade regression

The first production smoke exposed a case absent from clean-origin fixtures: an existing version-1 IndexedDB connection in an older tab prevents the new version-2 cache from opening. Because the graph awaited the optional cache before requesting its server payload, it remained on the loading screen without a server or console error. Production was rolled back immediately.

`openDb` now rejects a blocked cache read so the caller falls back to the authorized server route. If the old tab later closes, the pending upgrade can complete and future calls reuse that connection. Every successful connection closes on `versionchange`, preventing the current release from blocking a future upgrade. Cache contents, account/scope separation and server authorization are unchanged.

The new unit test fails against the deployed code and passes with the fix. A real Chromium test holds a version-1 database in a second page, verifies immediate server fallback, closes that page, verifies recovered scoped caching/account isolation, and successfully upgrades again to version 3 without blockage or page errors. The controller now includes this check before comparisons. Raw browser evidence is `cache-upgrade-correctness-sept23.json.gz`. The new code affects the tree cache only; the completed Sources measurements remain applicable to Sources.

The first cache follow-up passed the two-tab regression but exposed a second case in the existing production session: another pending upgrade can queue an open without emitting `onblocked`. That production attempt was also rolled back. The browser regression now holds both a legacy connection and another pending upgrade in separate pages; it fails before the final change and passes after bounding optional cache-open waiting to 250 ms. The pending open remains shared (no retry flood), and its eventual successful connection is still reused. This timeout applies only to optional IndexedDB access; no network/database timeout or measurement budget was increased. Evidence: `cache-upgrade-queued-correctness-sept23.json.gz`.


## September 23 final production health and main comparison recovery

The [post-production counter observation](performance/health-production-final-sept23.json.gz) and [matching error-log audit](performance/health-production-final-sept23-audit.json.gz) cover one uninterrupted hour after the corrected application went live. Counters remained at 401019232. The documentation-only PR40 rebuild did not change runtime code or database schema. No partial or rolled-back window is counted as this pass.

The new same-Mac main comparison captured **1,080 complete desktop baseline visits**, thirty per journey/cache state, with no journey failures or scheduling interruption (maximum heartbeat gap 1,010 ms). Its only recorded HTTP failures are the existing expected synthetic Insights briefing failures; recovery validation accepts that narrow fixture exception. This is a baseline, not an improvement claim.

The separate mobile baseline fragment stopped with 118 recorded visits and one navigation timeout across a **925,359 ms host scheduling gap, 11:20:40–11:36:06 UTC**. The controller refused recovery around that journey failure and cleaned up the fixture. Preserve the entire failed fragment; none of its mobile samples will be used in the accepted comparison. Resume only the separately completed desktop baseline and run all thirty mobile baseline blocks anew, followed by both after profiles. This changes neither thresholds nor readiness and does not erase the failed attempt. Root `AGENTS.md` joins `docs/` as an allowed documentation-only change when checking otherwise identical application/measurement provenance.

Raw evidence: [controller status](performance/main-interrupted-sept23-status.json.gz), [complete desktop baseline](performance/main-interrupted-sept23-journeys-before-desktop-part0.json.gz), [failed mobile fragment](performance/main-interrupted-sept23-journeys-before-mobile-part1.json.gz), [mobile failure log](performance/main-interrupted-sept23-journeys-before-mobile-part1.log.gz). Final matched results remain pending.


## September 23 provisional desktop pair and mobile test correction

**Contention qualification:** another task’s retained local photo benchmark started at 14:30:45 UTC and measured from 14:31:25, while this desktop after run ended at 14:31:43. Its figures are provisional, not an accepted isolated comparison. Preserve the entire pair and repeat both desktop arms; do not selectively replace its last block.

The provisional same-Mac desktop pair contains 1,080 baseline and 1,080 implementation visits (30 per journey/state), zero journey/page/unexpected HTTP errors and no scheduling interruption. Expected synthetic Insights briefing HTTP 500 responses remain recorded. All 46 cold usability groups pass; 168/184 total usability groups and all measured feedback groups pass. Warm-tree p95 is 166.61→166.18 ms, within-30-second tree 265.45→166.41 ms, and expired tree 166.55→166.08 ms; the warm-tree regression gate passes. Person-detail cold entry improves 599.72→250.85 ms and Branch discovery cold entry 434.78→205.31 ms.

This is not an all-target pass. Sixteen warm/expired groups miss 300 ms: Insights expired entry and evidence in three cached states; member profile warm/expired; Photos expired entry; record review/reopen in all three cached states; Changes expired and Export warm/expired. Eight step comparisons exceed max(10%,50 ms): cold Insights entry 384.06→923.07 ms, cold Photos entry 384.86→907.25 ms, expired Photos gallery 83.93→200.60 ms and next page 83.50→198.72 ms, Export cold/warm/expired roughly 117–132→899 ms, and cold tree 385.10→861.97 ms. These need cause attribution; a lower SQL duration does not explain or dismiss end-to-end regression. Raw [desktop comparison](performance/main-sept23-desktop-comparison.json.gz) contains every group and milestone.

The mobile after run exposed a test assumption: on returning to the original focal person, the application correctly restores its open detail sheet. The old journey then waits for the absent “Show details” opener, times out, and leaves the sheet blocking the next navigation. A separate real-browser reproduction showed the populated sheet, enabled edit control, no pending requests and no console errors. The full failed mobile fragment and diagnostic are retained; their measurements are not accepted.

The corrected mobile drawer step explicitly permits already-restored usable content, waits for either the opener or the unchanged enabled/hydrated detail readiness, and records whether an action occurred. Restored steps have null click/feedback timings, never a recycled previous-click duration. Both before and after manifests use the same rule; readiness and numeric budgets are unchanged. Smoke setup now checks cold, warm, within-30-second and expired states before repeated measurements. The previously completed desktop pair uses its original contract and is reported separately as contended evidence. A fresh matched mobile pair is required under the corrected contract; old mobile timings are not combined with it. No runtime application change is made by this correction.

Raw: [desktop after](performance/main-sept23-journeys-after-desktop-part0.json.gz), [complete mobile baseline under the old contract](performance/main-sept23-journeys-before-mobile-part1.json.gz), [failed mobile after fragment](performance/main-sept23-journeys-after-mobile-part1.json.gz), [failure log](performance/main-sept23-journeys-after-mobile-part1.log.gz), [independent original-journey diagnostic](performance/tree-mobile-diagnostic-sept23.json.gz).

The corrected [four-state mobile diagnostic](performance/tree-mobile-restored-wait-sept23.json.gz) passes with zero journey failures, no continuity interruption and restored-sheet handling confirmed for both within-30-second and expired visits in its [log](performance/tree-mobile-restored-wait-sept23.log.gz). TypeScript, focused harness lint and all 13 block-recovery tests pass.


## September 23 evening continuation

The corrected mobile baseline then stopped after 311 recorded visits when the Mac slept from 15:30:43 to 20:19:14 UTC (17,311,097 ms gap). A warm navigation timed out across that gap. The controller correctly rejected the whole fragment because it contains a journey failure; none of those timings are reused. Its prior four-state baseline smoke passed. Retained evidence: [raw visits](performance/mobile-restored-sleep-sept23-journeys-before-mobile-part0.json.gz), [failure log](performance/mobile-restored-sleep-sept23-journeys-before-mobile-part0.log.gz), [controller status](performance/mobile-restored-sleep-sept23-status.json.gz).

Repeat the complete desktop pair first, then the complete mobile pair sequentially, with no overlapping builds or benchmarks. This gives each profile its own matched before/after experiment; it does not relax the sample counts, expiry waits, readiness or failure accounting. The eight provisional regressions still need uncontended measurements and cause attribution. Static review identifies a possible contribution from replacing eager navigation prefetch with code-only intent warming, particularly for Export, but this is a hypothesis until request/paint traces verify it.

Separate upstream album/photo work advanced production to `a2cf189` and staging to `1abb50f`, verified at 20:20 UTC. The earlier completed production smoke and health hour apply to this task’s `2b9d613` runtime, not those later releases. The running performance comparisons remain explicitly frozen to that runtime; upstream changes will be preserved when this evidence branch is integrated.


## September 23 accepted isolated desktop comparison

The fresh desktop-only run completed at **21:36:23 UTC**, comparing frozen baseline `6dbcaa7` with `1bb6dd0` (application runtime identical to `2b9d613`). Each arm contains **1,080 visits**, 30 per journey/cache state, with zero journey/page/unexpected HTTP errors and no scheduling interruption; maximum heartbeat gap is 1,007 ms in each arm. The expected synthetic Insights briefing failures remain recorded (120 responses in the after arm). No overlapping benchmark was observed during this pair. It supersedes the earlier contended desktop timings without discarding them.

**170/184 usability groups pass**, including all 46 cold groups. All measured feedback groups pass, and per-journey ordinary interaction p95 ranges from 16 to 64 ms, below 200 ms. The warm-tree regression gate passes.

| Desktop p95 milestone | Before | After |
| --- | ---: | ---: |
| Person detail cold entry | 616.51 ms | 198.85 ms |
| Branch discovery cold entry | 438.11 ms | 200.16 ms |
| Member page cold entry | 404.04 ms | 135.40 ms |
| Print page cold entry | 450.10 ms | 183.98 ms |
| Records review cold entry | 451.31 ms | 167.45 ms |
| Cold tree transition | 370.42 ms | 368.32 ms |
| Warm tree transition | 166.12 ms | 166.67 ms |
| Within-30-second tree transition | 265.69 ms | 167.12 ms |
| Expired tree transition | 167.96 ms | 166.83 ms |

Four comparisons still regress above max(10%,50 ms): expired Photos gallery **83.32→184.42 ms** and next page **83.40→149.13 ms**, plus Export cold **117.20→900.30 ms** and expired **117.08→899.62 ms**. Cold Insights, Photos and tree regressions from the contended run do not reproduce. Attribution of the remaining four is open: trace request initiation, payload completion and usable paint before deciding whether navigation warming or expired reads need a change. Cold secondary navigation uses fewer requests (median 61→34), while the expired Photos journey uses more (18→85, bytes 980,547→1,110,593); these observations identify where to trace, not a proven causal explanation.

Fourteen groups still miss the 300 ms cached-state target:

| Journey / step | State(s) | After p95 |
| --- | --- | ---: |
| Insights entry | expired | 854.5 ms |
| Insights evidence | expired | 332.2 ms |
| Member profile | warm / expired | 867.8 / 867.9 ms |
| Person relative | expired | 866.2 ms |
| Photos entry | expired | 856.5 ms |
| Records review | warm / within30 / expired | 851.1 / 851.1 / 851.9 ms |
| Records reopen | warm / within30 / expired | 850.4 / 851.2 / 850.9 ms |
| Changes | expired | 900.9 ms |
| Export | expired | 899.6 ms |

The next action is request/render tracing for these groups, plus a complete fresh matched mobile pair under the corrected restored-sheet contract. Do not label the task an all-budget pass. With the lid closed at review time, no new build, benchmark or diagnostic browser loop was started.

[Full comparison](performance/desktop-isolated-sept23-main-comparison.json.gz), [baseline raw](performance/desktop-isolated-sept23-journeys-before-desktop-part0.json.gz), [implementation raw](performance/desktop-isolated-sept23-journeys-after-desktop-part0.json.gz), [controller provenance](performance/desktop-isolated-sept23-status.json.gz), [state/PDF correctness](performance/desktop-isolated-sept23-state-correctness.json.gz), [baseline four-state smoke](performance/desktop-isolated-sept23-baseline-smoke.json.gz), [implementation four-state smoke](performance/desktop-isolated-sept23-after-smoke.json.gz). All raw groups, errors and unmet milestones remain available. These results measure the original performance release, not the later upstream album/photo application changes.


## September 24: desktop regression traces (diagnostic, not a new benchmark)

A sequential baseline/after trace run on the same isolated fixture completed all
36 visits per arm, with zero journey failures and maximum heartbeat gaps of
1,002 ms. Runtime remains `2b9d613` (checkout `fa7fbc4`); later upstream Photos
and albums releases are outside this comparison. The accepted September 23
30-block results and all misses remain unchanged.

The Export cold trace reproduced the delay: its route response took 5.7 ms,
but a captured frame still showed the loading spinner 318 ms after that request;
the complete panel appeared in the next captured frame, at 343 ms. The locator
wait lasted another part of the interval and completed after 786 ms. The local
React runtime has a 300 ms Suspense fallback throttle; Playwright's visibility
polling backs off by 20/50/100/100/500 ms. These explain why a short server read
can produce a roughly 900 ms measured transition. Frames alone do not establish
hydration readiness, and these diagnostics do not replace the original usable
milestone or turn its missed budget into a pass. Baseline navigation prefetched
Export; the changed header disables route prefetch. Next action: investigate a
single bounded intent-prefetch for this authorized route, preserving the limit
on speculative reads and checking request counts and fresh permission decisions.

The expired Photos revisit reproduced the additional work: the after trace made
65 image-proxy requests after gallery entry, two Photos data reads, two route
reads and one storage redirect. Its thumbnail responses deliberately use
`private, no-store`, while the baseline original-image redirect permits a private
browser cache. Gallery/next-page remained below 300 ms in this diagnostic, but
their accepted p95 relative regressions remain recorded. Next action: assess a
scoped thumbnail reuse strategy against permission revocation; never change
these responses to public caching. The later upstream Photos rewrite also needs
its own evidence rather than inheriting these old-runtime results.

Several absolute misses include long selector waits in both arms (Records
review, member details and secondary navigation). They require separating
render/Suspense delays from observation polling before selecting a fix. This
trace does not establish a complete cause for every one of the fourteen misses.
The corrected matched mobile comparison remains pending.

Sanitized evidence: [attribution](performance/desktop-trace-sept24-attribution.json.gz),
[baseline diagnostic](performance/desktop-trace-sept24-baseline-smoke.json.gz),
[after diagnostic](performance/desktop-trace-sept24-after-smoke.json.gz).
Full browser traces remain private because they contain disposable session state.


### September 24 mobile interruption and Records attribution

The new mobile baseline stopped after 241 visits when the laptop slept from
07:35:58.834 to 07:46:15.542 UTC (616,708 ms). A navigation timed out across that
sleep. The controller rejected the whole fragment because it contained a journey
failure; none of these timings are accepted or reused. This is not a completed
mobile comparison. [Status](performance/mobile-sleep-sept24-status.json.gz),
[unmodified failed raw](performance/mobile-sleep-sept24-journeys-before-mobile-part0.json.gz),
[completed setup smoke](performance/mobile-sleep-sept24-baseline-smoke.json.gz).

The Records trace also contains a genuine server-read cost: eight fresh matching
candidate reads took 418–473 ms. The first resolve response took 499 ms, including
8 ms authorization, 473 ms candidate loading and 13 ms plan construction.
[Sanitized server stages](performance/desktop-trace-sept24-records-server.json.gz).
These misses cannot be attributed solely to browser polling. Candidate loading
currently reads 500-person pages sequentially. Next action: evaluate bounded
parallel page reads while retaining caller RLS, complete candidates, deterministic
ordering and fresh approval context. Never reuse an actionable plan merely to
make this milestone faster.


### September 24: bounded fresh Records candidate reads (production attempt rolled back)

The follow-up reads the first 500-person page alone, then at most three pages
concurrently through the same caller-scoped client. It preserves deterministic
page order, the existing projection and visibility filter, and rejects the entire
read if any page fails. It adds no browsing cache or actionable-plan reuse.
Trees below 500 candidates still make one request.

Thirty alternating matched reads per arm on the disposable PostgreSQL/PostgREST
fixture returned exactly the same 13,264 visible candidates (including original
updated-at values), with no hidden-person or anonymous-access leakage. This is
server-read evidence, **not end-to-end browser usability**:

| Fresh candidate read | Before | After |
| --- | ---: | ---: |
| Median | 396.46 ms | 157.45 ms |
| p95 | 402.91 ms | 161.71 ms |
| Requests per read | 27 | 28 |
| Maximum concurrent requests | 1 | 3 |

The additional request is an empty page at the end of the bounded batch. Raw
[matched results](performance/review-pagination-sept24.json.gz) retain all sixty
samples and output hashes. Full browser comparisons remain pending.

The branch now incorporates upstream `a2cf189`, including Photos/albums and its
stricter hydration check for links and parent buttons. The mobile restored-sheet
handling is preserved. The local comparison controller applies the two upstream
albums migrations only to its disposable after fixture; no hosted migration is
performed. Earlier desktop results still describe their recorded older runtime;
they must not be relabeled as measurements of this new combined application.


## September 24 rollback and September 26 scalar snapshot follow-up

Both ordinary local production builds and all four cache-state smoke journeys
passed on desktop and mobile at `c01333f`, along with the six state/PDF checks,
streamed hydration and the three-tab cache-upgrade regression.
[Smoke status](performance/combined-smoke-sept24-status.json.gz),
[after smoke](performance/combined-smoke-sept24-after-smoke.json.gz),
[state checks](performance/combined-smoke-sept24-state-correctness.json.gz).
Staging Research initially appeared blank because its preview flag was disabled
for the newer branch. The branch-specific preview flags corrected that configuration;
normal Research/Branch smoke passed with automatic research still off.

After PR41 merged, the native production build passed person, Sources, Research,
Branch discovery and Photos smoke. A subsequent tree refresh failed after the
existing eight-second database timeout in `get_tree_payload_snapshot`. The app
was rolled back to the prior `a2cf189` production build. The failing request did
not use the new Records candidate-loading path. [Sanitized incident evidence](performance/snapshot-timeout-sept24.json)
and the [failed observation](performance/health-production-followup-sept24.json.gz)
are retained; this window is never counted as healthy.

Read-only hosted metadata confirmed that JIT is disabled, shared-buffer disk reads
were zero for the recorded successful snapshot calls, and these calls accumulated
63,888 temporary blocks read and written over 33 calls. These cumulative counters
are not a matched benchmark and do not prove the timeout's cause.

The original synthetic graph had only parent/child relations and thirty places.
A separate, additive diagnostic fixture now contains 13,307 people, 22,093 relations
(including 4,600 partners with end-place lookups) and 1,381 places. It does not alter
the frozen browser fixture. Five-sample diagnostic comparisons did **not** reproduce
a regression from conditional place lookups; those queries are unchanged.
[Diagnostic plans](performance/payload-diagnostic-sept24.json.gz).

SQL scalar functions materialized the large result twice, once in the payload
function and again in its snapshot wrapper. Migration `202609260001` keeps the
exact scalar expressions but returns them directly from PL/pgSQL. The guarded
migration requires both captured original body hashes, retains the function OIDs,
owners, grants, STABLE/invoker behavior, defaults and search paths, and aborts on
an unexpected definition. No timeout, table data, projection, revision trigger or
permission is changed. The original seven migrations are not reapplied.

Thirty randomized matched executions per arm and role, with real RLS, JIT off and
the hosted 2,184 KiB work-memory setting, produced:

| Role | Before p95 | After p95 | Temporary blocks read, before → after |
| --- | ---: | ---: | ---: |
| Owner | 83.019 ms | 72.898 ms | 2,255 → 231 |
| Editor | 84.966 ms | 71.794 ms | 2,255 → 231 |
| Viewer | 83.388 ms | 71.788 ms | 2,255 → 231 |

This removes about 90% of temporary-file traffic; local p95 execution improves
12–16%, not a claimed 20% speedup. Adoption is based on eliminating the measured
unnecessary disk work in the failing read path. All six owner/editor/viewer and
hidden-mode comparisons returned byte-identical ordered JSON.
[All 180 executions, plans and equivalence results](performance/snapshot-review-sept26.json.gz).
These are SQL execution timings, not browser or hosted-response measurements.
The retained [five-sample wrapper diagnostic](performance/payload-materialization-sept24.json.gz)
is not included in the thirty-sample comparison.

The native migration/RLS suite, 120 concurrent multi-tree edits and all eight
single-response PT409 checks pass. A deterministic concurrency test pauses the
payload after its snapshot read begins, commits an edit in another connection,
and verifies that version and payload both still describe the original snapshot.
Reapplication is rejected. Initial local migration attempts exposed trailing-newline
handling and parser-location differences in default-expression metadata; both were
fixed before the passing native run. Failed local evidence remains retained.

The hosted timeout's cause is not conclusively isolated. Removing temporary result
copies is a measured improvement, not proof that the production failure is cured.
Normal authenticated staging/production smoke, a fresh uninterrupted post-release
hour with an exact-window error audit, and complete main browser comparisons remain
required. No blanket budget pass or production completion is claimed.
