# Performance verification and release

Work only in the isolated implementation checkout. Staging shares the production
database. Never use staging for fixture imports, repeat sweeps or SQL experiments.

## Local environment

Install dependencies with `npm ci` in `apps/web`, and Chromium with
`npx playwright install chromium`. Install native PostgreSQL 17 and PostgREST 14.5.
Run `RECORDS_POSTGREST_BIN=/path/to/postgrest npm run perf:environment`.
On macOS set `DYLD_LIBRARY_PATH=/opt/homebrew/opt/postgresql@17/lib/postgresql`.
This starts a disposable, loopback-only cluster, replays the real migration
sequence and seeds 13,307 synthetic people. Ctrl-C removes the cluster.
No environment files, hosted credentials or real archive are loaded. The local
auth gateway is a test stand-in; the SQL and RLS are real PostgreSQL/PostgREST.

`npm run perf:seed -- --url postgresql://127.0.0.1:55432/postgres` is the separate
seed command for an already migrated, empty local database. It refuses remote
hosts, connection-string overrides and nonempty archives.

Run `npm run perf:app -- build`, then `npm run perf:app -- start`. This wrapper
requires the isolated fixture config and refuses application environment files.
The dedicated session is written to ignored `scripts/perf/fixture-session.json`.

## Measurements

Run `npm run perf:db -- --output ../../docs/reports/performance/sql-results.json`.
This records 30 randomized samples per owner/editor/viewer read, after warm-up.
Plans and results are synthetic. Do not commit unsanitized plans from a family
archive: filter constants, query text, row content and identities first.

Run `PERF_JOURNEYS=/path/to/manifest.json npm run perf:journeys`. The manifest is
an array of `{name,start,ready,steps:[{name,click,usable,feedback?,optional?}]}`.
Selectors must refer to real interactive content, never skeletons or network idle.
The runner is sequential with randomized blocks, 30 measured repetitions, four
storage/cache states, actual 31-second expiration waits, desktop and the specified
mobile CPU/network settings. Document navigation and in-app steps are reported
separately. Browser LCP comes from PerformanceObserver; no fallback is labeled LCP.
Request count, encoded transport bytes, long tasks, event durations and Server-Timing
are recorded. HTTP/Supabase transport duration must never be labeled SQL execution.

Budgets remain those in the implementation specification. A failed selector or
journey is an error, not a missing fast sample. Report nearest-rank p95, medians,
all sample counts, failures and missing optional milestones explicitly.

## Release and rollback

Run the required TypeScript, ESLint, Vitest, production build and isolated real
PostgreSQL/PostgREST checks before deploying. Apply additive migrations locally
first, then production only after baseline/correctness/write-latency review.
Keep PT409 and the recovery's research hash/accounting/scheduling corrections.
Backfill and verify all revision rows before switching application reads.

Use `scripts/deploy-test.sh` and `scripts/promote-prod.sh` on the same clean commit.
Rebuild with production configuration. Observe database health for 60 minutes
after each release stage. Stop on timeout/retry/authorization/cache failures,
write latency worsening over 10%, or warm-tree regression above max(10%,50 ms).
Rollback the app to the previous production build independently of additive schema.
Never revert application conflicts to SQLSTATE 40001.

Implementation/cache-rule and benchmark-result sections will be finalized with
the tested release; the current implementation ledger is authoritative for status.
