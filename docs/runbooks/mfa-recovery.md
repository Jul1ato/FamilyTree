# Runbook: someone is locked out of two-factor

**Who this is for:** the tree owner (julianthegroot@gmail.com), who holds the
Supabase dashboard credentials.

**When to use it:** a relative — or you — has a verified second factor and can
no longer use it. Lost phone, wiped authenticator app, security key left on
another continent, dead laptop with the only Touch ID enrolment.

---

## Before anything else: there are TWO places a factor can live

This is the thing that will waste your time if you don't know it.

| Factor | Stored in | Visible in the Supabase dashboard? |
|---|---|---|
| Authenticator app (TOTP) | `auth.mfa_factors` (Supabase) | **Yes** — Authentication → Users |
| Security key / Touch ID | `public.webauthn_credentials` (ours) | **No. Never.** |

Supabase's hosted platform refuses to enable WebAuthn as a native MFA
factor — `POST /auth/v1/factors` answers `422 MFA enroll is disabled for
WebAuthn`, and the Management API answers "Enabling of MFA with WebAuthn
not currently supported" (verified 2026-08-04). So migration 0056 moved
the whole ceremony into this app: keys are ours, verified by
`@simplewebauthn`, and a completed challenge writes a row in
`public.mfa_session_verifications` keyed on the session id.

**Consequence for recovery:** deleting a locked-out person's factors from
the dashboard will appear to work and will not remove their security
keys. If they are stuck on a key, you have to delete the row (SQL below).
Look at *both* places before concluding anything.

## The short version

There are no recovery codes. Recovery is: **an admin deletes the stuck factor,
the person enrols a new one.** That takes about two minutes and needs the
Supabase dashboard, whose credentials are deliberately independent of the app —
so this still works when the app is exactly what you can't get into.

---

## Why there are no recovery codes

Supabase has no native MFA recovery codes (an open feature request since 2023).
We could generate a list of one-time codes ourselves and store hashes in a
table — and since 0056 we do own a way to mark a session as verified, so unlike
before, it would technically *work*.

That is exactly why it stays unbuilt. A recovery code is a long-lived secret
that grants the second factor to whoever holds it, which turns 2FA back into a
password: printed, photographed, pasted into a chat, kept in the same drawer as
everything else. The protection here exists because medical records are behind
it. Deliberately keeping the only bypass **out of band** — an admin, on a
different system, after confirming by voice — is the property worth having.

The sanctioned pattern is **more than one factor**, which is what the account
page nudges toward: a security key *and* an authenticator app. Two factors mean
the lockout below never happens. This runbook is the safety net for the case
where it does anyway.

---

## Recovery, step by step

1. **Confirm who you are talking to.** Phone them, or ask something only they
   know. This whole procedure is "an admin turns 2FA off for an account", which
   is precisely what an attacker would ask you to do. An email saying "hi it's
   your aunt, I lost my phone" is not confirmation.

2. Sign in at <https://supabase.com/dashboard> → project **familytree**.

3. **Authentication → Users**. Find the account by email.

4. Open the user. Under their MFA factors, **delete** the authenticator-app
   factor(s) they can no longer use. (Leave any factor they *can* still use —
   if they have a working one, they don't need this runbook.)

5. **Now check for security keys, which the dashboard does not show.**
   SQL Editor:

   ```sql
   -- What keys does this account hold?
   select c.id, c.friendly_name, c.device_type, c.created_at, c.last_used_at
   from public.webauthn_credentials c
   join auth.users u on u.id = c.user_id
   where u.email = 'them@example.com';
   ```

   Delete only the ones they can no longer use:

   ```sql
   delete from public.webauthn_credentials
   where id = '<id from above>';
   ```

   If you remove every key, also clear any stale session marks so nothing
   is left pointing at a factor that no longer exists:

   ```sql
   delete from public.mfa_session_verifications
   where user_id = (select id from auth.users where email = 'them@example.com');
   ```

6. Tell them to sign in normally and re-enrol at **Account → Two-factor
   authentication**. Order matters: **authenticator app first, then the
   security key** — the app button is refused otherwise, on purpose.

   The reason is worth knowing, because it looks like an arbitrary
   restriction. Supabase only refuses "enrol a factor from a half-signed-in
   session" when it can *see* a factor, and it cannot see ours. An account
   whose only protection is a key therefore looks factor-less to Supabase,
   and anyone holding a stolen session could add an authenticator of their
   own and walk straight past the key. Keeping one app on the account means
   Supabase's own check always fires. It also guarantees the backup you'd
   want anyway.

   For the same reason: if you delete factors for someone, delete **all** of
   them. Leaving a key with no app behind it recreates exactly the state the
   app refuses to create.

7. Check `auth_events_audit` afterwards: the re-enrolment writes an
   `mfa_enrolled` row with the factor type in `metadata`. There will be no
   `mfa_unenrolled` row for a dashboard or SQL deletion — neither went through
   the app — so note the date and who asked, somewhere durable.

### The same thing from a script

If the dashboard is unavailable, the service role can do it. Run this from a
machine that already has the service key in its environment — never paste the
key into a shared shell, and never commit it.

```ts
import { createClient } from "@supabase/supabase-js";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } }
);

const userId = "<uuid from Authentication → Users>";
// The ids to remove — NOT every factor. Step 4 above says to leave any
// factor they can still use, and a loop over all of them would strip the
// working backup key along with the lost one.
const doomed = ["<factor id>"];

const { data } = await admin.auth.admin.mfa.listFactors({ userId });
for (const factor of data?.factors ?? []) {
  console.log(factor.id, factor.factor_type, factor.friendly_name, factor.status);
}
for (const id of doomed) {
  await admin.auth.admin.mfa.deleteFactor({ userId, id });
}
```

Run it with `npx tsx <file>.ts` from `apps/web` — it uses top-level
`await`, so it needs an ESM entry point, and it needs
`SUPABASE_SERVICE_ROLE_KEY` in the environment.

This script only sees **authenticator apps**. `admin.auth.admin.mfa` is
Supabase's own API and knows nothing about `public.webauthn_credentials`;
for security keys use the SQL in step 5, or the same client against the
table:

```ts
await admin.from("webauthn_credentials").delete().eq("id", "<row id>");
```

If you do remove *every* factor, note that the person then has no second
factor at all, so `requireEnrollmentStepUp` lets them enrol a fresh one
straight away. If you leave one in place, they have to satisfy it first —
which is the point, but tell them so they aren't surprised.

---

## If the owner locks *himself* out

This is the case worth rehearsing, because there is nobody to call.

The Supabase dashboard login is a **separate account** from the app account. It
is not protected by the app's 2FA and does not depend on it. So a locked-out
owner recovers exactly as above — sign in to the dashboard, delete your own
factor, re-enrol.

Which means the dashboard account is now the real root of trust. Two
consequences:

- Put 2FA on the **Supabase account** as well, with a different second factor
  than the app uses (if one YubiKey is both, losing it loses everything).
- Keep the Supabase login recoverable through its own email, and make sure that
  mailbox has its own 2FA.

No family data is at risk in any of this: the encrypted medical blobs live in
Supabase storage and the key lives in Vercel. Deleting a factor changes who can
sign in, never what is stored.

---

## What we deliberately did not build

- **In-app recovery codes** — cannot mint AAL2 (see above). Security theatre.
- **An owner-facing "reset a member's 2FA" button** — it would be a new,
  permanently-armed path to disable someone else's second factor, guarded by
  nothing stronger than the owner's own session. The dashboard already does
  this job, needs a second set of credentials, and is used a handful of times
  per decade. If it is ever built, it should require an emailed confirmation to
  the affected account plus a 24-hour delay.
- **Email-based factor reset** — the whole point of the 2FA-before-password-
  reset check (`app/auth/reset/actions.ts`) is that owning the mailbox is not
  enough. A reset-by-email path would hand that back.

---

## The one lockout this app cannot prompt for

A factor added from the Supabase **dashboard** that the app has no
challenge UI for — a phone/SMS factor is the realistic case — makes the
account unusable: the gate sends the user to `/login/mfa`, which has no
code entry or key button to offer them. The page now says so plainly
instead of bouncing them back and forth, but the fix is this runbook:
delete that factor from the dashboard and have them enrol a security key
or an authenticator app instead.

So: **do not add factors from the dashboard.** Enrol from `/account` in
the app, which only offers the two kinds the app can actually challenge.

## Related

- `apps/web/lib/auth/mfa-stepup.ts` — the gate, and what "fresh" means.
- `apps/web/lib/auth/mfa-policy.ts` — the factor cap and the last-factor rule.
- `supabase/migrations/0051_medical_aal2_rls.sql` — why an aal1 session sees no
  medical rows at all.
- `docs/security/incident-response.md` — if this is not a lost phone but a
  suspected compromise, start there instead.
