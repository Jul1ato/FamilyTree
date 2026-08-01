# CI workflows

## security.yml

Runs on every push/PR to `main`. Working directory: `apps/web`.

1. `npm ci` — clean install from the committed lock file.
2. `node scripts/check-audit.js` — fails on any high/critical `npm audit`
   finding, except advisories on the allowlist inside that script.
   Everything currently allowlisted is a vulnerability bundled inside
   `next`'s own dependency tree (`postcss`, `sharp`, `brace-expansion`)
   with no non-breaking fix available — the only fix path npm offers
   downgrades `next` to `9.3.3`. Re-check and shrink that list whenever
   `next` is upgraded.
3. `tsc --noEmit` — type check.
4. `eslint .` — lint.

If `npm ci` fails with an `EUSAGE` sync error, `package.json` and
`package-lock.json` have drifted — run `npm install` in `apps/web` and
commit the updated lock file.

## supabase-keepalive.yml

Free-tier Supabase projects auto-pause after 7 days with no API
activity. This pings the Auth health endpoint (`/auth/v1/health`) every
3 days so the project never gets close to that limit. Also runnable
on demand from the Actions tab (`workflow_dispatch`).

Needs two repo secrets (Settings → Secrets and variables → Actions):
`SUPABASE_URL` and `SUPABASE_ANON_KEY` — same values as the
`NEXT_PUBLIC_*` ones in `apps/web/.env.local`.

## db-backup.yml

Free-tier Supabase has no automatic backups, and the genealogical data
is irreplaceable. This runs `pg_dump` daily at 03:00 UTC (also runnable
on demand via `workflow_dispatch`) and commits a gzipped snapshot to the
orphan `backups` branch: `familytree-YYYY-MM-DD.sql.gz`, one per day,
**never deleted**.

Needs one repo secret: `SUPABASE_DB_URL` — the **session pooler**
connection string (Supabase dashboard → Connect → Session pooler),
which includes the DB password. The direct connection is IPv6-only and
unreachable from GitHub runners, so the pooler URI is required.

Before committing, the job sanity-checks the dump (valid gzip, minimum
size, contains `COPY public.persons` rows) so a broken dump fails the
job instead of silently landing on the branch. Re-running the same day
skips instead of duplicating.

**The dump is encrypted with `age` before it is committed** — it covers
the `auth` schema (password hashes) as well as living people's data, so
plaintext on a branch is not acceptable. The job fails if the recipient
secret `BACKUP_AGE_PUBLIC_KEY` is missing rather than writing plaintext.
Files land as `familytree-YYYY-MM-DD.sql.gz.age`.

Restore:

```bash
age -d -i ~/familytree-backup-key.txt familytree-YYYY-MM-DD.sql.gz.age \
  | gunzip | psql "<new-project-session-pooler-url>"
```

(schema is also reproducible from `supabase/migrations/`). Key setup is
in `docs/security/manual-checklist.md`.

## verify-backup.yml

Monthly (1st, 04:00 UTC) and on demand. Pulls the newest
`*.sql.gz.age` off the `backups` branch, decrypts it with the CI-only
age identity (`BACKUP_AGE_CI_PRIVATE_KEY`), restores it into a scratch
Postgres 17 service container, and fails if `public.persons`, `trees`,
or `relations` come back empty or missing. A backup that has never been
restored is not a backup.

## deploy.yml

Present locally but not yet committed — verify ownership/contents
before adding it to this list.
