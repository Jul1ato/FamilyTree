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

Version lookups drop from about 10.5–10.9 ms p95 to about 2 ms. Full graph and print SQL remain within measurement variation; no payload rewrite was deployed. Person pages use a projection of the person and direct relatives (at most 5.299 ms p95 in this fixture), retaining caller-owned RLS and the original field/visibility semantics. The editing context is fetched separately on demand.

The experimental visible-people materialization improved execution only 10–11% and failed equivalence for schema-permitted cross-tree relationship endpoints in every role. It was rejected. Existing bounded Photos, Records counts, Changes, member activity and Inbox plans met the 150 ms SQL budget; no additional index was justified. Sparse inbox/records rows and highly compressible synthetic photo data limit extrapolation to richer archives.

## Write overhead investigation

The final warmed-session test used separate identical local databases, 30 samples per arm, rolled-back edits, and no per-sample DDL. Single-row baseline p50/p95: 0.435/0.547 ms; revision triggers: 0.495/0.590 ms. The median increase is 0.060 ms (+13.8%); the p95 increase is 7.9%. This was investigated: static transition plans and an UPDATE fast path removed repeated conflict-insert overhead, leaving the mandatory transactional counter update. The relative median exceeds 10% because the original write is under half a millisecond; it remains an explicit measured tradeoff.

For 500-row statements, baseline p50/p95 was 96.676/116.197 ms; with revisions 96.847/119.753 ms (+0.18% median, +3.1% p95). A statement increments each affected tree once. Four workers completed 120 multi-tree edits without deadlocks or lost increments. All recovery conflict HTTP tests still return one PT409 response.

Machine-readable timing samples and representative query plans are in `performance/sql-baseline-current.json`, `sql-after.json`, `sql-review.json`, and `sql-writes-session-final.json`. All data and query constants are synthetic. Every timing is retained; full plans are the nearest-p95 representative per role/query/arm.

## Browser journeys and remaining gates

The final baseline is `c171502ce9f32c86f9005b3eaeb9742d60e1ad8f`, including the newly added person pages/sharing and Polish localization. The after build includes the same upstream changes. Results are pending the full repeated sweep; passing smoke tests are not presented as percentile evidence.

The harness checks hydrated controls, decoded photos, populated evidence/review content and updated print navigation. Click feedback, usable content, optional PDF completion, real LCP, long tasks, interaction duration, compressed bytes, request counts and server stages are separate measurements. Automatic AI generation intentionally fails against a local fixture so chart usability does not depend on a paid external service. The local Redis adapter executes real limiter Lua; archive responses are synthetic.

Open acceptance gates: final browser budgets/sample counts; warm-tree regression threshold; complete integrated TypeScript/lint/Vitest/build checks; additive migration backfill/permission verification; staging smoke plus 60-minute database health window; same-commit production promotion plus 60-minute health window. Any final missed budget must remain named here with its cause and next action.
