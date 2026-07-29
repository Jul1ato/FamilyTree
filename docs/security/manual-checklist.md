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
- [ ] **Storage → `person-avatars` bucket is PRIVATE.** If it is currently
      public, flip it to private and tell the developer — the code must
      switch `avatarPublicUrl` (`apps/web/lib/tree/fetch.ts`) to
      `createSignedUrl`.
- [ ] Record each verified setting in `supabase/README.md` → "Hosted
      dashboard configuration" so drift is auditable.

## 5. Secret rotation — do immediately after the rate-limiter deploy

- [ ] Rotate `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Settings → API →
      regenerate). Update Vercel env + `.env.local`.
- [ ] Rotate `AUTH_HOOK_SECRET` and re-register the Send-Email Auth Hook.
- [ ] Rotate `RESEND_API_KEY` (Resend dashboard). Update Vercel env +
      `.env.local`.

## 6. Monitoring & alerting

- [ ] Supabase log drain (Settings → Log Drains) to your log sink.
- [ ] Vercel → Observability → alerts on auth-failure spikes, elevated
      429 rates, and 5xx bursts → email/Slack.

## 7. Git history rewrite aftermath (after Phase 4.1 force-push)

- [ ] Every other clone of the repo must be re-cloned (not pulled).
- [ ] If the repo was ever public on GitHub: old commits can persist via
      forks/PR refs — contact GitHub support to purge cached objects.

## 8. External validation (optional, for the last mile)

- [ ] Work through the OWASP ASVS L2 checklist in `docs/security/`.
- [ ] Consider a third-party penetration test.
