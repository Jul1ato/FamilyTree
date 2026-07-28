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

## deploy.yml

Present locally but not yet committed — verify ownership/contents
before adding it to this list.
