# Incident response

One page, written for the moment you actually need it. Work top-down;
each section is independent.

**Absolute rule that still applies under pressure: never delete or
overwrite genealogical data.** Archive first, then act. If a containment
step would destroy data, take a backup first (§5).

| What | Where |
|---|---|
| Hosting | Vercel project `family-tree` |
| Database / Auth / Storage | Supabase project |
| Rate limiting | Upstash Redis |
| Email | Resend |
| Backups | `backups` branch, `*.sql.gz.age` (age-encrypted) |

---

## 1. Rotate credentials

Do these in order of blast radius. After each rotation, update **both**
Vercel env vars and local `apps/web/.env.local`, then redeploy.

| Secret | Where to rotate | Notes |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API → roll key | Highest impact: bypasses all RLS. Rotate first. |
| `SUPABASE_DB_URL` (GitHub secret) | Supabase → Settings → Database → reset password | Breaks `db-backup.yml` until updated. |
| `AUTH_HOOK_SECRET` | Supabase → Auth → Hooks → regenerate | Must re-register the Send-Email hook with the new secret or signup/reset emails stop. |
| `RESEND_API_KEY` | Resend dashboard → API Keys | Revoke old key after the new one is live. |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash console → database → REST | Limiter fails **open** while wrong — rotate fast. |
| Vercel deploy token | Vercel → Account → Tokens | Also stored as `VERCEL_TOKEN` GitHub secret. |
| `BACKUP_AGE_*` keys | `age-keygen` (see manual-checklist §6) | Old backups stay readable only with the OLD private key — keep it, don't destroy it. |

## 2. Force every user to sign out

Rotating the JWT secret invalidates every outstanding access and refresh
token immediately:

Supabase → Settings → API → **JWT Settings → Generate new secret**.

Consequences: all sessions drop, the anon/service keys are re-issued
(they embed the secret), so §1 rows for `SUPABASE_*` must be redone right
after. Users simply sign in again; no data is affected.

For a single account: Supabase → Authentication → Users → user → **Sign
out user** (revokes that user's refresh tokens only).

## 3. Revoke all outstanding invites

Invites are capability URLs. Expiring them is reversible (new ones can be
minted), and per the data rule we expire rather than delete:

```sql
-- Run in Supabase SQL editor. Archives nothing because nothing is lost:
-- the rows stay, they just stop working.
update tree_invites
   set expires_at = now()
 where accepted_at is null
   and expires_at > now();
```

To see what was outstanding first:

```sql
select id, tree_id, role, created_by, created_at, invited_email
  from tree_invites
 where accepted_at is null and expires_at > now();
```

## 4. Lock down / kill traffic

- **Vercel Firewall** → enable challenge mode or block by IP/ASN/path.
- **Take the app offline**: Vercel → Deployments → promote a known-good
  deployment, or disable the production domain.
- **Supabase** → Settings → API → temporarily disable the anon key's
  access by rotating it (§1) if the abuse is API-direct.
- Rate limits are app-side in `apps/web/lib/ratelimit.ts`; tightening a
  window and redeploying takes ~2 minutes.

## 5. Restore from backup

Backups are age-encrypted daily dumps on the `backups` branch.

```bash
git fetch origin backups && git checkout backups
ls familytree-*.sql.gz.age | sort | tail -5     # pick one

age -d -i ~/familytree-backup-key.txt familytree-YYYY-MM-DD.sql.gz.age \
  | gunzip > restore.sql
```

Restore into a **new** Supabase project first and verify before pointing
production at it — never restore over live data as a first move:

```bash
psql "<new-project-session-pooler-url>" < restore.sql
```

Then re-run migrations if the backup predates any: `supabase db query
--linked -f supabase/migrations/00XX_*.sql` (never `db push` — remote
history is stale).

Verify: `select count(*) from persons;` and `from trees;` are non-zero
and match expectations. `verify-backup.yml` does this monthly and will
have flagged a broken archive already.

If the private age key is lost, backups are unrecoverable — this is by
design. Check that it is where you think it is *before* you need it.

## 6. Genealogical data was exposed

1. Snapshot the evidence (logs, the exposed artifact) into the private
   archive outside the repo — do not delete it.
2. Establish scope: which trees/persons, which time window. Query
   `auth_events_audit` (login/IP history), `membership_audit` (who was
   granted access when), and Supabase logs.
3. Revoke: invites (§3), sessions (§2), memberships that shouldn't exist
   (`memberships` rows — record them in `membership_audit` first).
4. If personal data of living people left your control, GDPR notification
   duties may apply (72h to the supervisory authority for a personal-data
   breach). The data subjects here are family members — tell them.
5. If data leaked via git history, see §7.

## 7. Secrets or PII committed to git

```bash
# Archive first — never delete.
cp <file> ~/HOME_ALL/Business_Home/familytree-private-data/

# Then purge from history.
brew install git-filter-repo
git filter-repo --invert-paths --path '<path>' --force
git push --force origin main
```

Then:
- Rotate anything that was in the file (§1) — assume it is compromised
  regardless of how briefly it was pushed.
- Every other clone must be **re-cloned**, not pulled.
- On GitHub, old objects can survive in forks and PR refs: contact GitHub
  Support to purge cached views if the repo was ever public.
- Confirm: `git log --all --oneline -- '<path>'` returns nothing.

## 8. After the fire

- Write down what happened and when, while it's fresh.
- Re-run `docs/security/manual-checklist.md` end to end.
- If a control failed, fix the control, not just the instance.
