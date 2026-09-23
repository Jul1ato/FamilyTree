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

## weekly-digest.yml

**08:00 UTC every day**, plus `workflow_dispatch` (with a `dryRun`
input). `curl`s `/api/cron/weekly-digest` with a Bearer token — that
token is the only thing guarding a route that can email every member of
every tree, so treat the secret like a password.

Needs two repo secrets: `CRON_SECRET` (same value as the app's env var)
and `DIGEST_SITE_URL` (the app origin, e.g. `https://app.stamboom.xyz`).

Daily does not mean daily mail. Each tree's owner or admin picks its
cadence on `/t/<id>/settings/emails` (`tree_email_settings`, migration
0058): daily, weekly, every two weeks, monthly, or off, plus which
member roles are addressed. The route computes that tree's most recently
completed period and asks `digest_runs` (migration 0050) whether it has
already been sent — so a weekly tree gets one mail and six mornings of
`already_sent`, and the daily dispatch is what lets a tree that was
skipped (out of time, over the run cap) be picked up the next morning
with the same ledger key.

The same idempotency makes the manual dispatch safe when a scheduled run
looks like it failed. The job prints the route's JSON — which names
every tree, its cadence, its window, and why it was skipped — even when
the request fails, because that is where the diagnosis lives.

The digest opens with two or three sentences written by Claude from that
week's changes, marked as such in the mail. It is a bonus and never a
precondition: no `ANTHROPIC_API_KEY`, no credit, a refusal or a timeout
all mean the same email without its opening — never a tree that goes
unmailed. `ai` in the per-tree JSON says whether a summary was written,
and at most three trees pay for one per run.

## weekly-story.yml

Sunday 16:00 UTC, plus `workflow_dispatch` (with a `dryRun` input).
`curl`s `/api/cron/weekly-story`, which picks one deceased ancestor per
tree, has Claude write 250–400 words from the tree's own records, and
emails it to every member who hasn't opted out.

Reuses `CRON_SECRET` and `DIGEST_SITE_URL` — nothing new to provision on
GitHub — but the app additionally needs `ANTHROPIC_API_KEY` set, and the
route refuses to run (loud 500, naming the variable) without it.

Cadence is per tree here too — weekly, every two weeks, monthly or off,
but no daily: one story is one model call per tree per locale. Still
dispatched weekly rather than daily for the same reason. Idempotent per
(tree, period) via `story_runs` (migration 0057), which also records who
was written about so later periods rotate away from them.

Kept at a different time of day from the digest on purpose: Resend's
free tier is ~100 mails a day, and the two mailings should never compete
for it.

`dryRun=1` generates the story and returns the rendered HTML in
`sampleHtml` without sending anything or writing a ledger row — the way
to see what a family will actually receive. The job strips that field
before printing, since it is a whole email.

## Deployment

Vercel's native GitHub integration deploys `main` directly. The old
`deploy.yml` workflow has been removed so a release does not depend on
GitHub Actions billing or create a duplicate, author-amended deployment.
Apply required compatible migrations and verify the release candidate on
staging before updating `main`. See `docs/runbooks/deploy.md`.
