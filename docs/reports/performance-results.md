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

Sources was added on main after the nine-journey baseline was frozen. The separate before application is `4168cc9`. Its synthetic source fixture has 500 sources, 10,000 person links and 64 documents in addition to the 13,307-person tree. Sources browser results remain pending.

The first matched SQL experiment (`5e6c77d`, Actions 34870439851, PostgreSQL 16) recorded 900 randomized samples: 30 per role/read/variant. All 15 complete JSON comparisons passed. Replacing repeated `medical_person_visible` lookups with the already-authorized tree decision, while retaining caller RLS, produced these initial-list p50/p95 values:

| Role | Original ms | Optimized ms |
|---|---:|---:|
| Owner | 1367.252 / 1500.974 | 25.196 / 26.436 |
| Editor | 1372.042 / 1412.426 | 25.487 / 26.240 |
| Viewer | 1428.550 / 1484.290 | 32.215 / 32.955 |

Next-page and document-filter p95 values are ≤33.197 ms after this change. Linked-relative detail p95 drops from 8.369–8.657 ms to 3.714–4.005 ms. This read-only rewrite changes no index or write path and meets the adoption threshold. Samples and representative plans: `performance/sql-source-visibility.json.gz`.

In that first experiment, relative-name search still missed the 150 ms SQL target: optimized p95 was 556.401–616.139 ms. The nested plan showed roughly 476–508 ms in JIT compilation, plus repeated searches over linked people. A subsequent candidate materialized matching relatives once and joined their source links. Its results stayed identical, but compilation still dominated, so migration `202609149003` also disables JIT only within this bounded read function. The caller's setting is restored on return, as verified by the native SQL suite. No timeout, RLS policy, index, write path or global JIT setting changed.

The final matched run (`4bf8e7f`, Actions 34872648527) retains 900 samples and all 15 exact JSON comparisons in `performance/sql-sources-final.json.gz`. Every optimized read meets the 150 ms SQL budget:

| Read | Original p95 across roles (ms) | Final p95 across roles (ms) |
|---|---:|---:|
| Initial library | 579.676–611.001 | 27.136–35.331 |
| Next page | 584.151–607.059 | 27.350–34.928 |
| Documents | 213.690–288.073 | 27.764–35.900 |
| Relative-name search | 574.434–589.301 | 17.301–19.683 |
| Linked-relative details | 8.638–9.306 | 4.319–5.050 |

These are matched comparisons within that GitHub runner. Differences in original timings between separate runner experiments are not claimed as improvements. This diagnostic run used JIT on for the original and the function's JIT-off override for the optimized read.

Production configuration was then verified: PostgreSQL 17.6, JIT off, no database/role JIT overrides (`performance/database-jit-settings.json`). The authoritative deployment-setting comparison therefore uses JIT off for **both** arms. Actions 34875896543 at `399e6db` passed all 15 exact comparisons and retained 900 samples in `performance/sql-sources-production-setting.json.gz`:

| Role | Initial library original p50/p95 (ms) | Optimized p50/p95 (ms) |
|---|---:|---:|
| Owner | 207.985 / 1406.883 | 26.010 / 27.463 |
| Editor | 210.108 / 1419.885 | 26.161 / 27.962 |
| Viewer | 220.236 / 1463.742 | 33.015 / 35.140 |

Original list readings vary substantially; both percentiles and every raw sample are retained. The median improvement alone is 85–87%, so acceptance does not depend on the high original p95 values. Under the same JIT-off setting, relative-name search drops from 87.357–92.606 ms median to 16.868–17.620 ms; its final p95 is ≤18.346 ms. All optimized list/filter p95 values are ≤35.846 ms and detail p95 ≤4.660 ms. Both Sources migrations are accepted; neither is remotely applied yet. The function-local JIT setting adds protection for JIT-enabled environments; production's measured gain comes from the query rewrites.

Application CI at `5e6c77d` passed TypeScript, lint and 2,234 tests (eight skipped; 214 files passed, one skipped). The native PostgreSQL/PostgREST job passed all migration, authorization, concurrent-edit and eight single-response conflict checks. Current Sources browser correctness and release gates remain open; these are SQL and automated application results, not deployed page timings.
