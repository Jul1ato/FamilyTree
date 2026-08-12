# Runbook: shipping a change

**Who this is for:** whoever is deploying — in practice, Julian.

**The one rule:** nothing reaches `app.stamboom.xyz` without having sat on
`test.stamboom.xyz` first, as the same commit. The scripts enforce that;
you do not have to remember it.

---

## The two environments

| | test.stamboom.xyz | app.stamboom.xyz |
|---|---|---|
| Who uses it | you | the family |
| Vercel target | Preview | Production |
| `NEXT_PUBLIC_SITE_URL` | `https://test.stamboom.xyz` | `https://app.stamboom.xyz` |
| Database | **currently shared with production — see the gap below** | the real archive |
| Reached by | `./scripts/deploy-test.sh` | `./scripts/promote-prod.sh` |
| Rolled back by | just deploy again | `npx vercel promote <old-url>` |

Both live in the same Vercel project (`family-tree`), which is what lets a
production deploy and a test deploy be the *same commit compiled against
different configuration*. `test.stamboom.xyz` is pinned to the git branch
name `staging` in its Vercel domain settings — not because a `staging`
branch exists, but because pinning it to any branch stops
`autoAssignCustomDomains` from handing it to the next production deploy.
Don't unpin it.

## Shipping something

```bash
git commit -am "..."          # the tree must be clean; the SHA is the gate
./scripts/deploy-test.sh      # typecheck, lint, tests, build, then test.stamboom.xyz
# ... actually use it ...
./scripts/promote-prod.sh     # refuses unless test.stamboom.xyz is on this exact commit
```

`promote-prod.sh` asks you to type the short SHA back before it touches
production. That is deliberate friction, and it is the last thing standing
between a tired evening and the family's archive.

## Why production is rebuilt instead of promoted

`vercel promote` re-points production at an existing build without
rebuilding it, which sounds like the stronger guarantee — you ship the
exact bytes you tested. It is the wrong tool here.

`NEXT_PUBLIC_*` variables are compiled into the JavaScript bundle at build
time. The test build is compiled against the test environment. Promoting
that artifact to production would ship test configuration — and, once the
staging database exists, a test database — to real customers. The two
properties are mutually exclusive:

- same bytes promoted ⟹ same configuration ⟹ same database
- separate test database ⟹ separate build ⟹ not the same bytes

Data isolation wins, so **the commit is the unit of promotion, not the
bundle**. `promote-prod.sh` proves the commit matches and rebuilds.

`vercel promote` still has one correct use, and the script prints it:
rolling production *back* to an earlier production build. That is safe
precisely because that build was already compiled with production
configuration.

## Rolling back

Production rollback is instant and does not rebuild:

```bash
npx vercel ls family-tree --prod      # find the last good deployment
npx vercel promote <that-url>
```

Roll back first, diagnose second. A rollback is free; an outage is not.

## Migrations

A migration is not covered by any of the above, because both environments
currently share one database — applying it affects production immediately,
whatever the app is doing. Until the staging database exists (below):

```bash
supabase db query --linked -f supabase/migrations/00NN_name.sql
supabase migration repair --status applied 00NN
```

Apply the migration **before** promoting the code that needs it, and write
migrations so the currently-deployed code survives them (add columns, don't
rename; make new columns nullable or defaulted). Production is running the
old code for the minutes between the two steps.

## The gap: test.stamboom.xyz shares production's database

This is the one piece of the pipeline that is not finished, and it is not
an oversight — Supabase's free tier allows **two active projects per
organisation** and both are already in use (`VertAI`, `familytree`), so a
third could not be created.

What that means today: `test.stamboom.xyz` is a genuine test of the
**code**, and no test at all of anything that **writes**. Deleting a person
there deletes them for real. Running an import there imports for real.

To close it, one of:

1. **Pause or delete the `VertAI` Supabase project** if it is dormant —
   frees the slot at no cost.
2. **Upgrade the `familytree` organisation to Supabase Pro** (~$25/month),
   which also brings daily backups and branching.

Then, to build the staging database:

```bash
supabase projects create familytree-test \
  --org-id snhblzryxrriffqyajal --db-password '<generate one>' --region eu-central-1

# Replay the whole ledger into it, in order. Storage buckets are created
# by migrations (0048, 0049, 0054, 0059, 00085), so this brings those too.
for f in supabase/migrations/*.sql; do
  supabase db query --project-ref <new-ref> -f "$f"
done
```

Then point the **Preview** target at it — production's variables must not
be touched:

```bash
npx vercel env add NEXT_PUBLIC_SUPABASE_URL preview
npx vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY preview
npx vercel env add SUPABASE_SERVICE_ROLE_KEY preview
```

Finally, add `https://test.stamboom.xyz/auth/callback` to the new project's
allowed redirect URLs, or sign-in on test will bounce.

`NEXT_PUBLIC_SITE_URL` is already split per target and needs no change.
