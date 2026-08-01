# Security hardening — manual steps (dashboards & accounts)

Code-side hardening is committed in the repo; the items below can only be
done in external dashboards. Check them off as you complete them.

## 1. Upstash Redis (rate limiting) — required before prod deploy

- [ ] Create a free account at upstash.com and create a Redis database
      (region closest to Vercel deployment region).
- [ ] Copy the REST URL + token into `apps/web/.env.local`:
      `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
- [ ] Add both vars to the Vercel project (`family-tree`) → Settings →
      Environment Variables (Production + Preview).
- Note: without these vars the app runs but **rate limiting is disabled**
  (fails open with a logged warning).

## 2. Cloudflare Turnstile (CAPTCHA)

- [ ] Cloudflare dashboard → Turnstile → Add site (domain:
      `app.stamboom.xyz`; widget mode: Managed).
- [ ] Put the **site key** in `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Vercel env
      + `.env.local`). The widget renders only when this is set.
- [ ] Supabase dashboard → Authentication → Attack Protection → Enable
      CAPTCHA protection → provider **Turnstile** → paste the **secret key**.
- [ ] Test: login form shows the Turnstile widget and sign-in succeeds.

## 3. Vercel Firewall / WAF

- [ ] Vercel dashboard → project `family-tree` → Firewall → enable the
      managed ruleset (OWASP core rules if available on plan).
- [ ] Add rate-limit rules (generous; app-level limits are tighter):
      - `/login*` — e.g. 60 req/min per IP
      - `/invite/*` — e.g. 60 req/min per IP
      - `/api/*` — e.g. 300 req/min per IP
- [ ] Enable bot protection / challenge mode for suspicious traffic.
- Note: no `vercel.json` in the repo today; if the plan tier supports
  committed firewall config, mirror these rules in `vercel.json`.

## 4. Supabase hosted dashboard settings

The repo's `supabase/config.toml` only affects local dev. Verify in the
hosted project (Dashboard → Authentication):

- [ ] Password minimum length ≥ 12.
- [ ] Leaked-password protection (HaveIBeenPwned) ON.
- [ ] Email OTP expiry ≤ 3600s.
- [ ] Refresh-token rotation + reuse detection ON.
- [ ] **Storage → `person-avatars` bucket: flip to PRIVATE** — it was
      verified public on 2026-07-29. The app now serves avatars through
      the membership-checked `/api/avatars/*` route, so flip the bucket
      **after** this code is deployed to production (flipping earlier
      breaks avatars on the old deployment; nothing else is affected).
- [ ] Record each verified setting in `supabase/README.md` → "Hosted
      dashboard configuration" so drift is auditable.

## 5. Secret rotation — do immediately after the rate-limiter deploy

- [ ] Rotate `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Settings → API →
      regenerate). Update Vercel env + `.env.local`.
- [ ] Rotate `AUTH_HOOK_SECRET` and re-register the Send-Email Auth Hook.
- [ ] Rotate `RESEND_API_KEY` (Resend dashboard). Update Vercel env +
      `.env.local`.

## 6. Backup encryption keys (age)

Backups now contain the `auth` schema (password hashes) and are encrypted
before they touch the `backups` branch. `db-backup.yml` **fails** until
the recipient key is configured.

Generate the offline recovery key on your own machine:

```bash
brew install age
age-keygen -o ~/familytree-backup-key.txt      # keep OFFLINE, back up on paper/USB
grep 'public key' ~/familytree-backup-key.txt  # -> age1...
```

- [ ] Repo secret `BACKUP_AGE_PUBLIC_KEY` = that `age1...` public key.
- [ ] Store `~/familytree-backup-key.txt` somewhere offline. **If this is
      lost, every encrypted backup is unrecoverable.**

Optional but recommended — a CI-only key so `verify-backup.yml` can prove
restores work without ever touching the offline key:

```bash
age-keygen -o ci-key.txt
```

- [ ] Repo secret `BACKUP_AGE_CI_PUBLIC_KEY` = its public key.
- [ ] Repo secret `BACKUP_AGE_CI_PRIVATE_KEY` = full contents of `ci-key.txt`.

Restoring by hand:

```bash
age -d -i ~/familytree-backup-key.txt familytree-YYYY-MM-DD.sql.gz.age \
  | gunzip | psql "<session-pooler-url>"
```

- [ ] Consider moving the `backups` branch to a **separate private repo**
      so a compromise of this repo's credentials doesn't also expose the
      backup archive.

## 7. Monitoring & alerting

- [ ] Supabase log drain (Settings → Log Drains) to your log sink.
- [ ] Vercel → Observability → alerts on auth-failure spikes, elevated
      429 rates, and 5xx bursts → email/Slack.

## 8. Git history rewrite — done for `main`, NOT for other branches

On 2026-08-01 `git filter-repo` purged these from **every local ref**:

- `Demonstratie.MDB 20260410_2033-backup.hzb`
- `familytree.json`
- `parse-report.json`

Archived first (checksums verified) to
`~/HOME_ALL/Business_Home/familytree-private-data/`. A pre-rewrite bundle
of the whole repo is at
`~/HOME_ALL/Business_Home/familytree-prerewrite-backup-20260801-154545.bundle`
— **it still contains the PII**, so keep it private or delete it once
you're confident the rewrite is good.

Only `main` was force-pushed. **These remote branches still carry the
files in their history:**

- [ ] `ia`
- [ ] `v6/algorithm`
- [ ] `v6/spike`
- [ ] `v6/prep`
- [ ] `v6/match-framework`
- [ ] `fix/import-widths`
- [ ] `v4/baseline`

Until they are force-pushed (their local copies are already rewritten) or
deleted from GitHub, the data is still reachable there. To finish:

```bash
git push --force origin ia v6/algorithm v6/spike v6/prep \
  v6/match-framework fix/import-widths v4/baseline
# or, if they are finished spikes:
git push origin --delete v6/algorithm v6/spike v6/prep v6/match-framework
```

Aftermath:

- [ ] Every other clone of the repo must be re-cloned (not pulled) —
      pulling will merge the old PII-bearing history straight back in.
- [ ] Old commits can persist on GitHub in PR refs and forks even after a
      force-push. Ask GitHub Support to purge cached views/unreachable
      objects, especially if the repo was ever public.

## 9. External validation (optional, for the last mile)

- [ ] Work through the OWASP ASVS L2 checklist in `docs/security/`.
- [ ] Consider a third-party penetration test.
