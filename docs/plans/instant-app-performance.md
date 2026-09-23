# Make FamilyTree feel instant: implementation and handoff specification

## 1. Objective, established decisions, and starting point

Improve **time to usable content**, interaction responsiveness, and database efficiency. Preserve the main tree’s existing fast feel.

### Established decisions

- Recently loaded browsing data may be reused for **30 seconds**.
- After that, retain existing content while checking for updates.
- Saves, approvals, and access decisions must use current server validation.
- Preserve features, current visual design, and the current Supabase plan.
- No framework migration, new paid service, or wholesale tree-viewer rewrite.
- AI generation, archive retrieval, 3D generation, and PDF creation are separate long-running operations. They must provide immediate feedback without blocking navigation or existing content.
- Prioritize deployed app journeys. Optimize local `/tools/...` routes only if they are included in the implementation’s release scope.

### Required starting point

The implementation agent must:

1. Read the current deployment and Supabase recovery runbooks.
2. Resolve the final deployed recovery commit and migration state. The inspected recovery checkout was `/tmp/familytree-conflict-recovery`, branch `codex/supabase-conflict-recovery`, at `5b872fd`; **verify again rather than assuming this remains the final revision**.
3. Create a separate `codex/instant-navigation` worktree from the verified release. Do not overwrite unrelated changes in the main workspace.
4. Preserve the recovery’s `PT409` correction, explicit conflict retry, research accounting, and scheduling controls.
5. Confirm the recovery’s stable-database acceptance window before collecting a new baseline.

Staging currently shares production’s database. Repeated benchmarks, fixtures, SQL experiments, and migration regression tests must use an isolated database.

### Source map

Within the selected checkout, inspect these areas before editing:

| Area | Existing entry points |
|---|---|
| Cached tree rendering | `components/tree/FamilyTreeViewerV6.tsx`, `lib/tree/cache.ts` |
| Payload and version reads | `lib/tree/fetch.ts`, tree payload API, deployed payload/version RPCs |
| Shared navigation | Tree layout, `components/nav/TreeNav.tsx` |
| Insights | `lib/insights/server.ts`, `lib/insights/ai.ts`, Insights page and briefing/evidence endpoints |
| Background collaboration | `components/collaboration/Inbox.tsx`, collaboration provider/API |
| Print | Print page, `get_tree_print_payload`, print model/options components |
| Photos | Production Photos page and `PhotosWorkspace` |
| Records review | Existing review dialog, resolution cache, research conflict handling |

Use deployed definitions as the database source of truth; historical migration files may contain superseded function overloads.

## 2. Historical measurements and corrected measurement contract

### Measurements already obtained

Recorded on **September 13, 2026**, using a local production build and a **13,307-person tree**. The initial sweep covered 38 route variants; follow-up checks produced the measurements below.

**These are diagnostic observations, not a validated ranking of perceived speed.**

- “Settled” measured selected network completion and included a **500 ms quiet window**.
- The final checks used **one measured sample per page**, after a warm-up.
- Background-request exclusions changed between groups.
- Browser HTTP caching was disabled, but persistent application storage was not consistently reset.
- First-paint values are FCP where recorded; the original harness incorrectly labeled its fallback values as LCP.
- The checkout differed from production, and testing overlapped the database incident/recovery.
- Transfer values below are recorded resource totals in **KiB**, excluding the main document in that calculation. They are not established production payload sizes.

| Page / route | Recorded settled time | First contentful paint | Resource transfer |
|---|---:|---:|---:|
| Main tree — `/t/:treeId/tree-v6/:personId` | 9.736s | 0.300s | 8,934 KiB |
| Internal debug viewer — `/t/:treeId/debug-v2` | 5.231s | 0.368s | 8,855 KiB |
| Insights — `/t/:treeId/insights` | 4.945s | 0.244s | 364 KiB |
| Reunion tool — `/tools/reunion` | 4.474s | 0.508s | 8,825 KiB |
| Photos tool — `/tools/family-photos` | 3.491s | 0.332s | 8,824 KiB |
| Health tool — `/tools/family-health` | 2.783s | 0.348s | 8,789 KiB |
| Ask AI tool — `/tools/ask-ai` | 2.492s | 0.444s | 8,794 KiB |
| Member profile — `/t/:treeId/members/:userId` | 2.438s | 0.288s | 386 KiB |
| Print tool — `/tools/print` | 2.029s | 0.396s | 8,784 KiB |
| Changes — `/t/:treeId/changes` | 1.798s | 0.300s | 363 KiB |
| Printable tree — `/t/:treeId/print/:personId` | 1.667s | 0.232s | 343 KiB |
| Export settings — `/t/:treeId/settings/export` | 1.387s | 0.252s | 329 KiB |
| Person health — `/t/:treeId/health/:personId` | 1.380s | 0.252s | 343 KiB |
| Inbox — `/t/:treeId/inbox` | 1.376s | 0.244s | 341 KiB |
| Members — `/t/:treeId/members` | 1.281s | 0.240s | 329 KiB |
| Login — `/login` | 0.618s | 0.096s | Not retained in completed JSON |

The tree already renders cached data before background revalidation finishes. Its 9.736s observation therefore **does not prove a nine-second wait to use the tree**.

Earlier runs produced much larger outliers, including approximately 19.65s for the Health tool and 30–44s for tree/health settlement. Those runs were affected by overlapping work or incomplete request tracking and must not become acceptance baselines.

Raw follow-up logs, if still present:

- `/tmp/familytree-page-audit-settled.log`
- `/tmp/familytree-page-audit-secondary-ready.log`
- `/tmp/familytree-page-audit-settled-secondary.log`

### New benchmark definition

Add a repeatable browser benchmark using Playwright as a development dependency, running against an isolated app/database environment.

Test these journeys:

- Trees list → main tree → person drawer → another person.
- Tree → Insights → another Insights topic → evidence.
- Tree → Photos → next page → photo detail.
- Records → Review → close → reopen.
- Members → profile → back.
- Tree → print → change style/paper → download.
- Changes, Inbox, health, and export navigation.
- Browser back/forward and revisits after cache expiration.

For each journey, test:

1. **Cold application storage:** fresh browser context, empty HTTP cache and IndexedDB.
2. **Warm visit:** populated caches, same signed-in user.
3. **In-app revisit within 30 seconds.**
4. **Revisit after 30 seconds.**

Record explicit milestones:

| Milestone | Meaning |
|---|---|
| Feedback | Button acknowledges action or dialog shell opens |
| Usable | Required content is present and primary controls work |
| Refresh complete | Background data revalidation finishes |
| Optional work complete | AI, export, or other deferred operation finishes |

Use readiness markers tied to actual rendered state: interactive tree cards, populated charts, first photo row, actionable review content, profile information, and print preview. Neither a skeleton nor generic network idle establishes usability.

Run 30 measured repetitions per critical journey/profile, with randomized blocks and no overlapping full sweeps. Record median, nearest-rank p95, errors, and sample count.

Profiles:

- Desktop: unthrottled, fixed recorded viewport and browser version.
- Mobile: 390×844 viewport, 4× CPU slowdown, 150 ms network latency, 1.6 Mbps download, 750 Kbps upload.

Collect real LCP through `PerformanceObserver`, long tasks, interaction timings, compressed bytes, request counts, and server-stage timings. Label Supabase request duration separately from SQL execution duration.

### Performance budgets

| Experience | Target |
|---|---:|
| Click feedback/dialog shell | p95 ≤ 100 ms |
| Warm revisit to usable content | p95 ≤ 300 ms |
| Cold visit to usable content, desktop | p95 ≤ 1.5s |
| Cold visit to usable content, mobile | p95 ≤ 2.5s |
| Ordinary interaction latency | p95 ≤ 200 ms |
| Refresh of existing content | No blanking, reset scroll, or lost input |

If a budget is missed, report the failing journey and measured cause. Do not redefine “usable” or silently relax the budget.

## 3. Implementation work packages

### A. Database profiling and query optimization

**Purpose:** improve first visits and reduce database work, independently of client caching.

1. Capture deployed RPC definitions, policies, indexes, and available statement statistics. Do not reset production statistics.
2. Rank reads by total execution time, frequency, maximum duration, and returned rows.
3. Run `EXPLAIN (ANALYZE, BUFFERS)` on read queries in the isolated database, using realistic authenticated owner/editor/viewer identities. Inspect nested function queries when the outer plan hides their cost.
4. Separate execution, lock waits, network latency, JSON construction, and repeated calls.

#### Transactional revisions

Add `tree_read_revisions` with:

- `tree_id`: primary key and foreign key to trees.
- `graph_revision`: bigint, initially 1.
- `insights_revision`: bigint, initially 1.
- `access_revision`: bigint, initially 1.

Rules:

- Person, relationship, and referenced-place changes bump graph and Insights revisions.
- Relevant life-event changes bump Insights revision.
- Membership and ownership changes bump access revision.
- Visibility changes invalidate both data and access-sensitive caches.
- Inserts, updates, deletes, moves between trees, imports, and rollbacks are covered.
- Use statement-level transition-table triggers where supported, updating each affected tree once per statement in deterministic order.
- Provision/backfill revision rows transactionally. A missing revision is an error/fallback condition, never a valid “unchanged” result.
- Keep revision rows authorization-protected; application users cannot directly alter counters.
- Validate referenced-place dependencies from the deployed schema, including references crossing tree boundaries if permitted.

Replace aggregate-based `get_tree_version` with an authorized indexed revision lookup. Return a namespaced opaque string, such as `v2:<graph>:<access>`, preserving the existing string contract.

For full payload reads, return data and its revision from the same database snapshot through an additive RPC. The HTTP endpoint retains its existing behavior: 204 when unchanged, otherwise `{payload, version}`. Hidden-inclusive requests remain separate and are not served from the ordinary persistent cache.

#### Payload and list queries

- Compare `get_tree_payload_slim` with a rewrite that computes authorized visible people once and joins relationship endpoints against that set.
- Preserve output fields, ordering, placeholders, hidden-person semantics, and permissions.
- Retain production’s dedicated print RPC.
- Inspect Inbox, Changes, member activity, Photos, and Records counts/pagination.
- Add only indexes justified by execution plans. Never remove RLS or increase timeouts as a performance fix.

Adopt a query rewrite when results are equivalent and it materially improves the failing budget or reduces execution time by at least 20%. Verify it does not materially regress write latency.

SQL targets on the representative isolated dataset:

- Version lookup: p95 ≤ 50 ms.
- Bounded list/detail reads: p95 ≤ 150 ms.
- Bulk graph SQL execution: p95 ≤ 500 ms.

These exclude HTTP transport and browser rendering.

### B. Shared client data and navigation

Implement one session-scoped query store with operations to read, subscribe, invalidate, and clear a session.

Key:

`userId + treeId + accessScope + resource + normalizedQuery`

Behavior:

- Freshness: 30 seconds.
- Inactive eviction: five minutes.
- Limit: 100 entries and 10 MiB estimated serialized data; evict inactive least-recently-used entries first.
- Keep the large genealogy graph in its existing dedicated cache.
- Share pending reads across consumers. Cancel abandoned work when no consumer needs it.
- Ignore stale responses after invalidation, account changes, or navigation.
- Failed refresh retains previously loaded data with a retry state; authorization failure clears inaccessible data immediately.
- Broadcast invalidations across tabs without broadcasting cached family content.
- Successful mutations invalidate only affected resources.
- Exclude medical details, hidden-inclusive payloads, and actionable approval plans.

Scope IndexedDB graph entries by user/tree/visibility/schema version. Delete legacy unscoped entries during upgrade. Persistent data may render only within an authorized session/tree context; share-link data remains isolated.

Preserve filters, scroll position, selected person, and tree viewport. Use client navigation for internal routes. Prefetch shells/code on intent and limit speculative data loading to one request at a time.

### C. Insights snapshots and briefing reuse

Refactor `loadInsights` into separate authorization, revision lookup, statistics computation, and evidence loading stages.

- Cache **compact public statistics**, not raw genealogy or evidence-person arrays, in the existing server data cache.
- Key by user, tree, current access scope, normalized scope/comparison, Insights revision, UTC date, and calculation version.
- Cache lifetime: 15 minutes; revision changes select a new key immediately.
- Exclude active topic from computation keys when it only selects among already computed metrics.
- Authorize and obtain the current access scope before every cache access.
- Coalesce pending calculations within a server instance.
- Check revisions before/after a calculation. On change, retry once; if still changing, return a retryable snapshot-change response without caching mixed data.

Add `snapshotVersion` to Insights output. Briefing requests reuse the same statistics snapshot; their cache key uses snapshot version and locale instead of hashing the full genealogy.

Charts render independently of AI. Start uncached automatic briefing work after chart readiness. A slow or failed briefing cannot block chart navigation.

Evidence requests remain paginated and accept an optional expected snapshot version. If it differs from current data, return HTTP 409 with `error: "snapshot_changed"`; refresh charts before loading corresponding evidence. Do not show old chart counts beside current evidence without acknowledging the change.

### D. Page-specific work

| Area | Required behavior |
|---|---|
| Records | Open review shell immediately; reuse available record metadata and immutable evidence. Preserve current permission/revision validation and explicit conflict retry. |
| Photos | Retain pagination; use sized thumbnails and reserved dimensions. Load originals and 3D models on demand. |
| Members | Render primary profile data before contribution history. Share overlapping activity reads. |
| Health | Load selected-person information; fetch medical sections only when opened. |
| Print | Retain dedicated payload and visible preview. Reuse graph/layout for presentation-only options; move expensive recomputation off the main thread. Generate PDFs on demand. |
| Main tree | Preserve cache-first loading, worker layout, and viewport culling. Make additional architectural changes only for measured readiness failures. |
| Local tools | If shipped, replace unconditional full-tree reads with person details/search; load graph data only for relationship-dependent features. |

### E. Background traffic

- Put inbox state and polling in one shared provider; badges and Inbox consume it.
- Allow one pending poll per resource.
- Pause polling when hidden. Coalesce focus events.
- Back off transient failures at 5, 15, 30, then 60 seconds; respect a longer server `Retry-After`.
- Never automatically replay conflicting writes.
- Defer badges, presence, and speculative requests until primary content is usable.
- Remove delivery from the Inbox read’s critical path only after verifying the durable outbox worker’s existing scheduling and delivery-latency guarantees. If that prerequisite fails, retain delivery behavior and optimize duplicated reads first.

## 4. Tests, artifacts, and acceptance

### Required correctness tests

- Revision updates for every dependency; rollback leaves revisions unchanged.
- Concurrent edits, multi-tree statements, and bulk imports do not deadlock or create excessive revision-row contention.
- Old clients’ version strings trigger a fresh payload, then subsequent unchanged reads return 204.
- Query result equivalence across roles, hidden endpoints, placeholders, and pagination.
- Cache freshness/eviction, deduplication, invalidation, cancellation, and out-of-order responses.
- Sign-out, account switching, membership revocation, role changes, and share-link isolation.
- No stale approval replay or duplicate spending.
- Briefing failure leaves charts usable; image failure leaves navigation usable; PDF generation leaves controls responsive.
- Back/forward preserves view state and unsaved input.

Use existing Vitest and database-test infrastructure. Extend the isolated database harness to include the new migrations and revision tests; do not create a production-connected test script.

Verification commands from the implementation checkout:

```bash
cd apps/web
npx tsc --noEmit
npx eslint components lib app
npx vitest run --reporter=dot
npm run build
```

From the repository root, run the recovery’s real PostgreSQL/PostgREST tests:

```bash
RECORDS_POSTGREST_BIN=/path/to/postgrest \
  python3 apps/web/scripts/test-records-db.py
```

Add documented `perf:seed`, `perf:db`, and `perf:journeys` commands. Seed/SQL-experiment commands must reject non-local database targets. Browser benchmarks must default to local targets and use dedicated test accounts.

### Handoff artifacts

Create these during implementation:

- `docs/plans/instant-app-performance.md`: this specification, resolved starting SHA, assumptions, and work-package status.
- `docs/reports/performance-baseline.md`: historical measurements above plus the corrected baseline.
- `docs/reports/performance-results.md`: before/after journey and SQL results, environment, sample counts, and remaining failures.
- `docs/runbooks/performance.md`: reproducible setup, commands, cache/revision rules, monitoring, and rollback.
- Machine-readable benchmark results and sanitized query plans, without credentials or family content.

Every completed work package records its commit, tests, measurements, migration status, and remaining dependencies so another agent can resume without rereading this conversation.

## 5. Release sequence and stop conditions

Use separate reviewable commits:

1. Benchmark infrastructure and baseline.
2. Additive revision infrastructure and SQL tests.
3. Verified query optimizations and atomic payload/version reads.
4. Shared client cache/navigation.
5. Insights reuse.
6. Remaining page and background improvements.

Test all migrations locally first. Since staging shares production’s database, remote migration application is a production change. Use additive migrations compatible with both the old and new app; backfill and verify revisions before switching reads.

Follow the existing staging-first release scripts. Promote the **same tested commit**, rebuilt with production configuration. Do not deploy the unrelated contents of the dirty main workspace.

For each stage:

- Compare usable-content p50/p95, SQL duration, request count, bytes, errors, and write latency.
- Run a limited production smoke test, then observe database health for 60 minutes.
- Stop on renewed retry storms, timeouts, authorization/cache errors, or warm-tree readiness worsening by more than `max(10%, 50 ms)`.
- Treat sustained write-latency regression above 10% as a revision-trigger/query regression requiring investigation.
- Roll back the application stage independently. Retain additive schema and the Supabase recovery correction; never restore application-conflict `40001` behavior.

The work is complete when critical journeys meet their budgets, database work is reduced or unchanged, correctness tests pass, and the final handoff documents exact results. Any unmet target remains explicitly open with its measured cause and next action.


## Implementation ledger

Original verified release: `af117c3f2341db3529d1023aad5ca017eca822ed`, tree `c73409ba66d8627bc6e8294b40c74e30bfe7626e`. Production `b48447ac0a8d2ea80563b3eb8293868bffe71a20` was its CI author-normalized copy (Actions 34782118389). Recovery stability was confirmed September 13, 20:39–21:53 UTC: no ERROR/FATAL events, rollback counter 401018924 unchanged, 10/60 connections. Deployed migration ledger was verified through `202609130002`. The isolated worktree is `/tmp/familytree-instant-navigation`, branch `codex/instant-navigation`; the original dirty workspace remains untouched.

While this work was underway, person pages/sharing, photo cropping, note translation and Polish localization reached main. The user explicitly added person-page performance to this task. They are integrated through `6dbcaa7`, including the subsequently added Research / Branch discovery page, source documents and current membership controls. This upstream commit is the final browser comparison baseline, with Research and Branch discovery explicitly enabled in both local builds. The completed 960-sample desktop run at `c171502` is diagnostic only because it preceded this expanded scope. The earlier uncompressed desktop sweep is diagnostic only: local Next omits the CDN compression used by the hosted app.

| Package | Implementation commits | Verification and current dependencies |
|---|---|---|
| Measurement infrastructure | `8b14049`, `d43dda7`, `3bd8ade`, `0f86298` | Loopback PostgreSQL/PostgREST, synthetic 13,307-person fixture, Playwright, local gzip proxy and ephemeral Redis/archive stand-ins. Corrected browser repetitions pending. |
| A: revisions and atomic reads | `3e7dda5`, `649844d`, `d43dda7` | Real SQL/RLS tests, 120 concurrent multi-tree edits, all seven single-response PT409 HTTP tests pass. Version p95 ≤2.054 ms; graph ≤93.382 ms. Visible-people rewrite rejected: <20% improvement and cross-tree equivalence failure. A separate conditional place lookup optimization preserves all 12 role/visibility/cross-tree outputs and cuts p95 from ~116 ms to ~63 ms. Migrations 202609141001 and 202609141003 tested locally; not remotely applied. |
| B: scoped browsing/cache | `bd55d29` | Session/account/access isolation, 30-second freshness, bounded query cache, cancellation/invalidation, scoped IDB and cache-first graph tests pass. Browser expiry/view-state checks pending final sweep. |
| C: Insights reuse | `44f35e4` | Compact revision-bound server statistics, briefing reuse, late AI, 409 evidence refresh. Snapshot and cache tests pass. |
| D/E: pages/background | `845b704`, `e631090`, `3e7fffe` | Thumbnails, deferred history/medical, PDF worker, shared polling/backoff and intent code prefetch. Integrated CI at `3244b09`: 2,179 passed, 8 skipped. Latest Research additions have 19 passing focused tests; updated complete CI and browser checks pending. Inbox delivery retained: existing worker does not establish the required latency guarantee. |
| Added person pages | `bb07178` | Bounded SQL projection; full context only before editing; failed refresh retains page; revoked access clears it. 15 focused tests and real role/projection SQL tests pass. Profile SQL p95 ≤5.299 ms. Migration 202609141002 remains local. |
| Integration/release | `8fc7d79`, `7a7281e`, `86f9985` | Preserves person sharing, photo/note work and Polish support. Automatic production-push workflow replaced by staging-first promotion. Final checks, push/merge, remote migration, staging and production health windows remain open. |

Sustained write investigation: single-row median +0.060 ms (+13.8%), p95 +7.9%; 500-row bulk median +0.18%, p95 +3.1%. The absolute single-row counter-update cost was investigated and reduced with an UPDATE fast path. See machine-readable `sql-writes-session-final.json` for all samples. No recovery code, RLS or timeout setting was weakened.

Release health is monitored read-only. New production failures seen during other deployments reopen the quiet-window gate; they are not attributed to this isolated fixture. No hosted fixture, SQL experiment, migration or benchmark sweep has been run by this task.

Added Branch discovery work removes the full-graph ancestor-picker bootstrap, combines branch/settings reads under one membership check, and retains mounted review state across tab returns. Background checks never replay approvals or overwrite failed local selections. Initial picker SQL p95 ≤0.113 ms; substring search ≤7.830 ms, 30 samples per role/read. Migration 202609141000 reconciles the already-applied Polish constraints with a unique ledger version; source migrations 202609140001/002 are already remote and must not be reapplied.

Later upstream integration through `f52c7cf` preserves grouped navigation and family story/research separation. The browser baseline remains frozen at 6dbcaa7; after-build results include this small integration delta. The already-applied research migration 202609142001 introduced a new application 40001 conflict; migration 202609149001 corrects it to PT409, and the real HTTP suite now covers eight paths. Completed CI at 57fe076 passed 2,207 tests; current integration checks and release remain pending.

The user also added the new Sources library and detail pages. Upstream `4168cc9` is integrated. Commits `3b633ad` and `5e6c77d` add scoped source browsing, bounded card metadata, client search/history state, intent navigation, authorized document thumbnails and targeted invalidation. On a separate PostgreSQL 16 fixture with 500 sources/10,000 links, migration `202609149002` reduces initial-list p95 from 1,412–1,501 ms to 26–33 ms while retaining RLS. All 15 exact role/read comparisons and 900 samples are preserved in `sql-source-visibility.json.gz`. Migration `202609149003` (`4bf8e7f`) resolves matching people once and disables JIT within this read function only. The final matched run (Actions 34872648527) passes all 15 comparisons and 900 samples: list/filter p95 ≤35.900 ms, relative-name search ≤19.683 ms, detail ≤5.050 ms. Both rewrites are accepted but not remotely applied. CI passes 2,234 application tests and the native database suite. Sources has its own paired browser comparison (`6dba17a`) because it did not exist in the frozen nine-journey baseline. Both full browser comparisons and release remain open.

Production JIT was verified off with no role/database override. The authoritative Sources comparison reruns both arms with that setting (`399e6db`, Actions 34875896543): 900 samples, 15 exact comparisons, original list median 207.985–220.236 ms → 26.010–33.015 ms; optimized list/filter p95 ≤35.846 ms, name search ≤18.346 ms and detail ≤4.660 ms. Earlier JIT-on runs remain explicitly diagnostic. Current CI passes application and real database checks; browser comparisons, final build and release remain open. Read-only preflight confirmed all seven reviewed release migration versions absent from the live ledger; no performance migration has been applied.

## September 21 continuation

The operating system removed the temporary checkout and uncommitted private browser results during the pause. Commit `65c81f5` and all committed SQL artifacts were recovered intact from the pushed PR. Work now lives in `/Users/juliandegroot/HOME_ALL/Business_Home/familytree-instant-release`; private results live under `~/.codex/familytree-instant-private`, outside temporary cleanup. The original dirty workspace remains untouched. The missing September 14 browser results cannot support acceptance and are being rerun in full.

Current main remains `4168cc9`. Production resolves to `dpl_D55cyfGknyFqJ9mEeSTuiLpHqESa`, deployment SHA `59d1c991b56d9a76a378ea3177a3cac00d1ae443`; GitHub run 34868453779 confirms this was the old workflow's author-amended copy of `4168cc9`. Staging is `dpl_Hy1CyttQ2T88nKmYqBWxftZ82f1T` at the original `4168cc9`. Vercel's native Git link is absent. The PR replaces the main-push deployment with explicit staging-first verification; no release has been made by this task.

The fresh read-only migration ledger still contains recovery 130001/130002, source 140001/140002, and family-story/source-library 142001/142002. All seven reviewed performance/reconciliation versions remain absent. Their dry-run shape/ledger checks passed; no remote SQL mutation was made. A new sixty-minute health observation began at 09:31 UTC.

Both local production builds completed. The frozen baseline's nine journeys passed desktop and throttled-mobile smoke checks. Commit `9e24d01` makes smoke failures fatal and records atomic checkpoints, completion, app/harness revision and manifest digest. Full thirty-block before/after runs and Sources browser checks remain required.

The September 21 local timing run was interrupted by laptop sleep and is retained only as diagnostic evidence. Matched before/after and Sources comparisons now run in an isolated CI job (35590070267, `e46788b`); no cross-host percentile comparisons are accepted. Local browser correctness checks passed, finding and fixing native-history tree focal restoration and immediate-navigation nested scroll capture. PDF worker responsiveness and Sources refresh/image failure behavior are verified. Two interrupted/failed health windows are retained; the fresh window started at 10:33:47 UTC. Remote rollout remains pending.

A subsequent desktop smoke exposed a rapid-focus centering race. `e1c71fd` waits for the matching worker layout and cancels obsolete refresh animations; desktop/mobile smoke now has zero journey failures, 98 tree tests and the production build pass, and all six browser state/PDF correctness checks pass. Final timing comparisons run as matched per-profile jobs in Actions 35590822125 (`9482129`); initial run 35590070267 was cancelled and contributes no acceptance samples.

Browser timing acceptance was reopened after finding that the Linux fixture had not explicitly disabled JIT, although the SQL harness already matched production. `4669e2e` starts the disposable server with JIT off and verifies/records the setting. All earlier browser timings are diagnostic; authoritative before/after desktop, mobile and Sources comparisons now run in Actions 35614065081. Local/CI correctness checks remain valid. Remote health observation runs independently in 35611121109; no release or performance migration has been applied.


## September 22 current follow-ups

Current application changes are `0ea2c71` (stable streamed-child hydration boundary), `ce41545` (Sources native query navigation), `9b05acf` (authorized Sources SSR bootstrap preserving its original cache age), and `54bb982` (remove eager header tree-list prefetch). The current durable checkout remains `familytree-instant-release`; the working branch pushes to PR35's `codex/instant-navigation`.

Local full validation passes 2,257 tests/eight skipped, TypeScript, seven existing lint warnings, and a normal production build. The deterministic hydration regression, user/tree/query bootstrap isolation, fresh/expired reuse and caller-owned Sources RPC checks pass. A complete pre-bootstrap same-Mac Sources comparison has 480 visits and no errors: all desktop groups and all mobile within-30-second groups pass, while mobile cold entry regresses to 2,708.7 ms. The SSR follow-up therefore requires fresh matched measurements; prior after blocks are retained but cannot be reused for final acceptance.

The September22 11:15–12:15UTC live database counter observation and exact-window ERROR/FATAL audit pass. Local measurements stop and preserve evidence on lid-sleep gaps; resumable whole-block recovery retains every complete paired block before an interruption and repeats all incomplete blocks. GitHub remains blocked before jobs start by the account billing/spending restriction, including unrelated scheduled jobs. Fresh Sources and main-page measurements, final migration/schema checks, merge, staging/production smoke and separate health windows remain open. No remote migration or deployment has been made by this task.


September23 release update: user explicitly requested production rollout and removal of the old GitHub deployment bot after connecting GitHub directly to Vercel. The connection is verified (`main`, root `apps/web`); deployment workflow removed. All seven reviewed migrations applied at09:23UTC and post-migration schema/security/backfill/conflict checks pass. Existing production remains the captured rollback target until staged candidate validation and production promotion. Full main-page matched timing remains open; Sources measurement is completing independently.

September23 final Sources: 480 matched visits,30 per arm/profile/state,zero errors/no material regression. Cold entry p95 desktop754→171ms,mobile2297→1958ms. Absolute targets still open in12/72 groups; final main-page matched comparison remains deferred during requested rollout. Full raw evidence and limitations are in performance-results.md. Staging private smoke is underway after normal user sign-in; an old-production Insights timeout invalidated the first health window, and a new clean observation is required.
