# Database conflict storm: recovery and verification

On 2026-09-13, Postgres logs showed thousands of `stale_investigation` errors per
minute while API traffic was modest. The repeated backend was PostgREST PID
1789910, session started 2026-09-09 15:06:39 UTC, executing `research_checkpoint`.
The application raised SQLSTATE `40001` for an optimistic revision mismatch.
PostgREST 14.5 interprets this as a transaction serialization failure and retries.

Supabase documents the failure and `PT409` correction:
https://supabase.com/docs/guides/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b

## Recovery sequence

1. Capture deployed definitions, function grants, migration ledger, database
   activity and error metadata. Preserve an encrypted backup. Restrict incident
   artifacts to the operator; query text and archives contain private information.
2. Pause affected research/review RPCs by temporarily revoking EXECUTE from their
   existing application roles. Capture exact grants first. Include start v2,
   claim/reserve, checkpoint, scheduling, records approval and branch approval.
   Leave normal tree CRUD and cancellation available. Preserve job/evidence rows.
3. Deploy application code accepting both `40001` and `PT409` as HTTP 409. Conflict
   responses refresh the current revision but preserve local notes and never
   automatically replay the write.
4. Apply `202609130001_records_conflict_codes.sql`. It changes explicit error
   literals in seven exact function signatures, using their current definitions;
   it preserves ownership, ACLs, SECURITY DEFINER and search-path settings. An
   unexpected or unconverted function aborts the migration.
5. Match repeating log `parsed.process_id` and session start against
   `pg_stat_activity` before terminating a backend. Never terminate all
   `authenticator` connections. In this incident containment ended the loop at
   19:59:39 UTC and the old backend subsequently disappeared, so no manual
   termination was necessary.
6. Restore captured EXECUTE grants, verify one controlled investigation and
   HTTP conflicts, then resume previously enabled scheduling. Do not activate
   an unrelated disabled scheduler or restart completed/partial historical jobs.
7. Monitor new-event timestamps for 60 minutes. The overview includes historical
   errors and its aggregate success percentage is not an application availability
   SLI. Compare API failure rate, rollback rate, connections and CPU/memory.

Rollback the application to a compatible production build if necessary, keeping
PT409 in the database. Reverting to 40001 reintroduces the incident. If permission
restoration must wait, leave research paused and explicitly record that state.

## Verification

```
RECORDS_POSTGREST_BIN=/path/to/postgrest python3 apps/web/scripts/test-records-db.py
python3 scripts/verify-backup.py backup.sql.gz --pg-bin /path/to/postgresql/17/bin
```

On macOS the downloaded PostgREST 14.5 binary can use the bundled libpq with
`DYLD_LIBRARY_PATH=/opt/homebrew/opt/postgresql@17/lib/postgresql`.
The HTTP tests exercise all seven functions, require one PT409 per request in
under two seconds, and verify the rejected requests did not create approval/job
rows. SQL tests cover RLS, concurrency, rollback, cancellation, leases and spend.

## Backups and alerts

`Database backup` stores encrypted public/auth dumps on the `backups` branch.
`Verify backup restore` now checks out verifier code separately from archives,
restores strictly in a disposable native PostgreSQL 17 cluster, compares every
COPY table's row count and tests foreign keys/RLS. It provisions omitted
extensions (`uuid-ossp`, `pgcrypto`, `pg_trgm`, `btree_gin`) and Supabase roles.
Both the scheduled 2026-09-13 archive (89 tables) and a current incident snapshot
(91 tables, including the accounting tables) passed the local verifier.

These dumps exclude Storage objects, storage metadata, hosted role grants,
platform configuration and migration history. They are not a complete Supabase
project backup. Preserve the separate migration/grant snapshot for recovery;
reapply reviewed grants and validate roles before exposing a restored project.
Never use these plaintext archives in a repository or public artifact.

`Database health` uses the existing database secret, read-only transactions and
five-second query timeouts. It fails on rollback rates above 10/s, application
functions raising custom 40001 errors, connection usage at/above 85%, or failed
connectivity. It is scheduled every five minutes; GitHub can delay schedules.
Workflow failures use GitHub Actions notifications, subject to the owner's
notification settings. The restore workflow fails on any unexpected restore
error. Neither check silently repairs or retries writes.

## Production verification on September 13

The conflict migration was applied and recorded after deploying compatible
application code. A comparison of 26 deployed functions confirmed that only the
seven conflict literals changed; all original grants, owners and settings were
restored. Two production stale RPCs returned PT409 in 0.762 and 0.171 seconds.
A rolled-back canary verified authenticated tree reads/edits and a research
start, claim, checkpoint and stale rejection without creating a charge.

The latest incident archive passed the repaired GitHub restore workflow:
https://github.com/Jul1ato/FamilyTree/actions/runs/34780841672
The database health workflow passed with zero rollbacks per second:
https://github.com/Jul1ato/FamilyTree/actions/runs/34781242077
Research recovery was invoked manually because its GitHub schedule was already
disabled before this incident; it returned HTTP 200 and dispatched no jobs.

Recovery also exposed a separate timeout in `branch_tree_revision`, which built
a large intermediate JSONB document. `202609130002_branch_revision_memory.sql`
serializes each full row in the same order and joins the exact canonical JSONB
array text before hashing. The original and replacement hashes matched across
all four restored trees. Production profiling after refreshing table statistics
measured 14.870 seconds for the original and 1.251 seconds for the replacement.
This keeps existing proposal hashes and approval safeguards intact. The migration
aborts if the deployed function differs from the captured definition.
