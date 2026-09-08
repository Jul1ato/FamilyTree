# Supabase — local dev

## Install the CLI (once)

```bash
brew install supabase/tap/supabase
```

## Start

From the repo root:

```bash
supabase start
```

This spins up Postgres (port 54322), the REST API (54321), Studio (54323),
Auth, and Storage in Docker. The `migrations/0001_init.sql` file is
applied automatically on first start.

Studio: http://localhost:54323

## Apply / reset

```bash
supabase db reset            # drop + recreate + rerun migrations
supabase db push             # push migrations to a linked remote project
```

## What the schema gives you

- `trees` + `memberships` — tenant model. Any authed user can create a
  tree; a trigger auto-inserts an `owner` membership.
- `persons`, `relations`, `places`, `occupations`, `sources`,
  `person_sources` — domain tables, all `tree_id`-scoped, all RLS-locked
  to members. Writes require `editor` or `owner`.
- `import_jobs` — progress tracking for .hzb uploads (M7).
- Helper SQL functions `is_tree_member(tree_id)`, `tree_role_for(tree_id)`,
  `can_write_tree(tree_id)` — used by every RLS policy.

## Known quirks preserved by the schema

- **>2 parents per person**: allowed. The source data has real unmerged
  duplicates (e.g. Jort Bouwman id 12187 with 3 parents). Renderer caps.
- **Haza date strings**: stored in `birth_date_raw` / `death_date_raw` as
  the original encoding. The decoded form (if any) goes in `birth_date` /
  `death_date`. No lossy conversion at import time.
- **Symmetric relations** (partner, lives_with): a CHECK constraint
  canonicalizes the pair to `person1_id < person2_id`, preventing the
  duplicate-row class of bug the prior POC hit.

## Hosted dashboard configuration (security checklist)

`config.toml` only affects local dev. These settings live in the hosted
project's dashboard and must be verified there; update this section
whenever one changes so drift stays auditable.

| Setting | Where | Required value | Verified |
|---|---|---|---|
| Password min length | Auth → Providers → Email | ≥ 12 | ☐ |
| Leaked-password protection (HIBP) | n/a — Pro-only | Done app-side in `lib/auth/pwned-password.ts` | ☑ |
| CAPTCHA (Turnstile) | Auth → Attack Protection | ON, secret set | ☐ |
| Access token expiry | Auth → Sessions → Access Tokens | 3600s | ☑ verified 2026-08-01 |
| Email OTP expiry | Auth → Providers → Email | ≤ 3600s | ☐ |
| Refresh token rotation / reuse detection | Auth → Sessions → Refresh Tokens | ON | ☑ verified 2026-08-01 |

| `person-avatars` bucket | Storage → Buckets | **PRIVATE** | ☐ |

Notes:
- The app serves avatars via `/api/avatars/*` (membership-checked signed
  URLs), so the bucket being private does not break anything **after**
  the avatar-proxy code is deployed. Flip the bucket only after deploy.
- Auth rate limits (Auth → Rate Limits) should stay at defaults or
  tighter; the app adds its own per-IP/per-email limits on top.

### Free-tier limitations (do not keep retrying these)

Two hardening options are gated behind Supabase Pro and fail with an
"available on Pro Plans and above" error on the free tier:

- **Leaked-password protection (HIBP).** Implemented app-side instead —
  `apps/web/lib/auth/pwned-password.ts` checks signup, password reset and
  password change against HaveIBeenPwned's k-anonymity range API. No
  upgrade needed; nothing to enable in the dashboard.
- **User session controls** (single-session enforcement, session
  time-box, inactivity timeout). No app-side equivalent — these would
  need Pro. Refresh-token reuse detection, which matters more, is
  available and enabled.

## Member last seen

Apply `00216_member_presence.sql` before deploying the last-seen UI. The app
records a server-timestamped heartbeat every 30 seconds for signed-in users
while the page is visible. The member roster and profile pages poll every
30 seconds; “Online” means a heartbeat in the last 90 seconds. Closing a tab
or losing connection therefore expires naturally, including with multiple tabs.
Older visits display a relative time or a local date and time. No historical
visits are inferred: users without a heartbeat show “Last seen unavailable”.

Presence is app-wide and readable only through a tree-membership-gated RPC.
Clients cannot write timestamps directly or submit another user's ID.
`tests/member_presence.sql` checks these boundaries in a scratch database.
