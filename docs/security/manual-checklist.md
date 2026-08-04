# Security hardening — manual steps (dashboards & accounts)

## START HERE — do these four, in this order (~20 min total)

Everything else in this file is either already done or can wait.

**1. ~~Protect the backup key~~ — DONE 2026-08-01.** Key saved to the
password manager; `db-backups-plaintext-archive/` deleted after verifying
all four GitHub archives decrypt to byte-identical plaintext. A full
recovery drill (fetch from `origin/backups` → age decrypt → gunzip →
inspect) returned 13,324 person rows, 1 tree, 7 auth users.

**2. ~~Turn rate limiting on~~ — DONE 2026-08-01.** Upstash Redis
(`perfect-treefrog-112286`, Frankfurt, free tier) is live; both vars are
set on Vercel Production and Preview and the limiter was verified to
block after 10 of 13 attempts against the real database.

> **Do not mark these Vercel vars as "sensitive."** This project deploys
> prebuilt (`vercel pull` + `vercel build` in CI), and sensitive values
> come back from `vercel pull` as the literal string `[SENSITIVE]`. That
> broke a production deploy once. `lib/ratelimit.ts` now degrades to
> "disabled" instead of throwing, and `tests/security/ratelimit-init.test.ts`
> guards it, but the variables still need to be non-sensitive to actually
> work in production.

**3. ~~Supabase toggles~~ — DONE 2026-08-01.**
   - Minimum password length **12** — set and verified (a 7-char signup
     is rejected with "Password should be at least 12 characters"). The
     app's own validation now reads the same number from
     `lib/auth/password-policy.ts`, so forms and server agree.
   - ~~Sessions → refresh token rotation + reuse detection~~ — **already
     ON**, verified 2026-08-01. Nothing to change on that page; the
     "User Sessions" block above it is Pro-only, skip it.

   *Leaked-password protection is Pro-only and returns "available on Pro
   Plans and up" on the free tier. Skip it — the app now does this check
   itself against HaveIBeenPwned (`lib/auth/pwned-password.ts`), on
   signup, password reset and password change. No upgrade needed.*

**4. Close three Dependabot PRs (1 min).** The `eslint 10`, `next 16` and
`typescript 7` ones fail CI for real reasons (breaking majors). Close them.
Merge the grouped minor/patch PR if you like.

### Not urgent — pick up whenever

- Cloudflare Turnstile / CAPTCHA (§2) — nice-to-have once rate limiting is on.
- Vercel WAF rules (§3) — may not exist on your plan tier.
- Purging the PII from the seven other branches (§8).
- Secret rotation (§5) — only needed if you think a key leaked.
- Moving backups off GitHub to object storage — see
  "Backup storage: when to move off git" at the end of this file.

---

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

- [x] Password minimum length = 12 — verified 2026-08-01.
- [x] Leaked-password protection — Pro-only in Supabase, so implemented
      app-side instead (`lib/auth/pwned-password.ts`, k-anonymity range
      API, fails open). Nothing to toggle here.
- [ ] Email OTP expiry ≤ 3600s.
- [ ] Refresh-token rotation + reuse detection ON.
- [x] **Storage → `person-avatars` bucket is PRIVATE** — done 2026-08-01
      via the Storage API, after the `/api/avatars/*` proxy was deployed.
      Verified: signed URLs still serve the images, and the anonymous
      `/object/public/...` URLs now return 400. (A cached 200 right after
      the flip is CDN staleness, not a failure.)
- [x] **Security keys work — and they are OURS, not Supabase's** (0056).
      Hosted Supabase refuses to enable WebAuthn as an MFA factor:
      enrolling returned `422 MFA enroll is disabled for WebAuthn` from
      `POST /auth/v1/factors`, and the Management API refused the flag:

          PATCH /v1/projects/<ref>/config/auth
          {"mfa_web_authn_enroll_enabled": true}
          → 422 "Enabling of MFA with WebAuthn not currently supported"

      So migration 0056 moved the ceremony into this app
      (`@simplewebauthn`, `lib/webauthn/server.ts`). Keys live in
      `public.webauthn_credentials`; a completed challenge writes a row in
      `public.mfa_session_verifications` keyed on the JWT's `session_id`,
      and `public.mfa_satisfied()` reads it — so enforcement stays in
      Postgres, where 0051 put it, rather than dropping back into the app.

      Two consequences worth remembering:

      * **The dashboard cannot see or delete a security key.** Recovery for
        a key is SQL — `docs/runbooks/mfa-recovery.md` step 5. If you
        delete factors for someone, delete **all** of them: a key with no
        authenticator app behind it is the one state the app refuses to
        create, because GoTrue then sees a factor-less account and would
        let a stolen session enrol a factor of its own.
      * **A key can only be added once an authenticator app exists**, and
        the last app cannot be removed while keys remain. Deliberate, not
        an ordering quirk — the reasoning is in `webauthn-actions.ts`.
      * **A key-only account never reaches `aal2`.** That is expected;
        `requireMfaStepUp` treats "session verified" as equal to aal2. Do
        not "fix" any aal2 check you find by tightening it back.

- [ ] **Turn the dashboard Passkeys toggle OFF** — Authentication →
      **Passkeys** (BETA). Nothing in the app uses it any more, and it was
      the suspected passwordless side-door: that page is worded as *sign-in*
      with passkeys, which would mean password + key silently becoming key
      alone. Leaving an unused authentication path enabled is not something
      to keep for tidiness. (The old open question about dropping the bare
      `webauthn` AMR method is now moot — our keys never touch AMR at all.)

- [ ] **Smoke-test on prod after deploying 0056**, with a real key:
      enrol at Account → "Add security key or Touch ID"; sign out; sign in;
      confirm the challenge appears and one touch clears it. Then confirm
      the database agrees. The SQL Editor runs with **no JWT claims**, so
      calling the functions bare returns `true` for everyone and proves
      nothing — the claims have to be set in the same statement batch:

          select set_config('request.jwt.claims',
            json_build_object(
              'sub', '<your user uuid>',
              'role', 'authenticated',
              'aal', 'aal1',
              'session_id', '<your session uuid>')::text, true);
          select public.mfa_satisfied(), public.mfa_gate_state();

      Get both uuids from `select id, user_id from auth.sessions order by
      created_at desc limit 5;`. Before the ceremony `mfa_satisfied()`
      must be `false`; after it, `true`. Also open a medical document
      while unverified and confirm it is refused rather than returning an
      empty list.
- [ ] **Leave "Limit duration of AAL1 sessions" OFF** (Authentication →
      Multi-Factor → Enhanced MFA Security), despite Supabase marking it
      "Recommendation: ON". That recommendation assumes MFA is mandatory.
      Here it is optional, and five of seven accounts will likely never
      enrol — if GoTrue does not exempt users who have no factor to
      verify, it would sign every relative out fifteen minutes after each
      login. The window it closes is already covered: an aal1 session
      cannot reach tree content (the layout gate) or medical rows (0051).
      Revisit only after both privileged accounts are enrolled and the
      behaviour can be tested against a factor-less account.
- [ ] **Keep SMS MFA disabled.** Not only for the Pro-plan cost: a phone
      factor is the one type the app has no challenge UI for, so enabling
      it creates the "method this app can't ask for" lockout that
      `docs/runbooks/mfa-recovery.md` exists to undo.
- [ ] Record each verified setting in `supabase/README.md` → "Hosted
      dashboard configuration" so drift is auditable.

## 4b. Two-factor on the two privileged accounts

Only the owner and the admin can reach medical documents, and migration
0051 makes the database itself refuse those rows to a session that hasn't
used a second factor. As of 2026-08-03 neither account has one enrolled,
which means the gate protects nothing yet.

- [ ] `julianthegroot@gmail.com` — a security key **and** an authenticator
      app as backup (Account → Two-factor authentication).
- [ ] `admin@example.com` — authenticator app **plus** a platform
      authenticator (Touch ID / Windows Hello) on their own machine.
- [ ] Put 2FA on the **Supabase dashboard account** too, with a different
      factor than the app uses — it is the recovery path for the app, so
      one key must not unlock both (`docs/runbooks/mfa-recovery.md`).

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

**Already done on 2026-08-01** — both key pairs were generated and the
three repo secrets are set (`BACKUP_AGE_PUBLIC_KEY`,
`BACKUP_AGE_CI_PUBLIC_KEY`, `BACKUP_AGE_CI_PRIVATE_KEY`). Encrypt/decrypt
was verified round-trip with both keys.

Private keys live in `~/HOME_ALL/Business_Home/familytree-private-data/`:

| File | Purpose |
|---|---|
| `familytree-backup-key.txt` | **Recovery key.** The only way to read backups if CI is gone. |
| `familytree-backup-ci-key.txt` | CI-only key, mirrored into the `BACKUP_AGE_CI_PRIVATE_KEY` secret. Disposable. |

- [ ] **Move `familytree-backup-key.txt` somewhere genuinely offline**
      (USB, password manager, printed). Right now it sits on the same
      laptop as everything else, which is better than plaintext backups
      but is not real offline storage. **If it is lost, every encrypted
      backup is unrecoverable.**

Restoring by hand:

```bash
age -d -i ~/familytree-backup-key.txt familytree-YYYY-MM-DD.sql.gz.age \
  | gunzip | psql "<session-pooler-url>"
```

- [ ] Consider moving the `backups` branch to a **separate private repo**
      so a compromise of this repo's credentials doesn't also expose the
      backup archive.

### Plaintext backups cleaned up (2026-08-01)

The four dumps from 07-29 → 08-01 predated the encryption and sat in
plaintext on the `backups` branch, each containing `COPY auth.users`
(password hashes) plus the full dataset. They were archived to
`familytree-private-data/db-backups-plaintext-archive/` (checksums and
gzip integrity verified), re-committed as `.age`, verified to decrypt
back to identical bytes, and the plaintext was purged from the branch's
history with a force-push.

- [x] Local plaintext archive **deleted 2026-08-01**, after verifying all
      four GitHub `.age` archives decrypt to byte-identical plaintext.
- [ ] GitHub may retain the old plaintext blobs as unreachable objects.
      Ask Support to purge them if you want that closed fully.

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

## Backup storage: when to move off git

The nightly dump is age-encrypted, so the data itself is safe from anyone
who merely reads the repo. Two known weaknesses, neither urgent today:

1. `BACKUP_AGE_CI_PRIVATE_KEY` lives in the same repo as the ciphertext,
   so anyone who can push a workflow can decrypt everything. Delete that
   secret (and `verify-backup.yml`) if you would rather verify restores by
   hand; the encryption is only as strong as that key's separation.
2. Git cannot prune. Encrypted blobs do not delta-compress, so the repo
   grows ~2.3 MB/day — roughly 0.8 GB/year, 4.2 GB in five years — and
   every clone pulls all of it. There is no way to apply a retention
   policy without another history rewrite.

**Trigger to act:** when `.git` approaches ~1 GB, or when the app holds
data for people outside the family. At that point move the upload target
from the `backups` branch to object storage (Cloudflare R2 or Backblaze
B2), keeping the age encryption exactly as it is, and using:

- **write-only credentials** — PUT but not DELETE, so a stolen CI token
  cannot erase the archive (today a force-push can, and did, twice);
- **object lock / versioning** for real immutability;
- **lifecycle rules** for retention (e.g. 30 daily, 12 weekly, 12 monthly)
  without rewriting history;
- an EU bucket, so the data stays in the same jurisdiction as the
  Frankfurt Supabase project.

Separately, Supabase Pro adds managed daily backups and Point-in-Time
Recovery as an add-on. That converts "we lose up to 24 hours" into "we
lose seconds" — worth it once an evening of data entry is painful to redo.
