-- 0056 — security keys as a real second factor, enforced in the database.
--
-- Why this exists at all: hosted Supabase will not enable WebAuthn as an
-- MFA factor. GoTrue answers `422 MFA enroll is disabled for WebAuthn`,
-- and the Management API refuses to turn it on ("Enabling of MFA with
-- WebAuthn not currently supported"). 0051 built the whole enforcement
-- layer on the assumption that a key would mint aal2 like TOTP does; it
-- never can. So the ceremony moves into this app (@simplewebauthn), and
-- the *result* of that ceremony has to be recorded somewhere Postgres can
-- read — otherwise the gate drops out of the database and back into the
-- application, which is exactly what 0051 was written to avoid.
--
-- The binding is the session id. Every Supabase access token carries a
-- `session_id` claim (= auth.sessions.id): server-issued, signed, stable
-- across token refreshes, and unforgeable without the project's JWT
-- secret. "Session X passed a key ceremony at T" is therefore a fact the
-- database can check with the same confidence it checks `aal`, and it is
-- scoped to one sign-in rather than to the account — a stolen session
-- does not inherit somebody else's verification.
--
-- Everything here is inert until a key is enrolled. With all three tables
-- empty, mfa_satisfied() reduces to precisely its 0051 body (see the
-- proof in the comment above it), so this migration can be applied ahead
-- of the code that uses it without changing behaviour for anyone.
--
-- Per-command policies only, never `for all` — a FOR ALL policy's USING
-- clause also applies to SELECT, which is how 0038 silently handed
-- editors read access until 0042 split it.

begin;

-- ─── Credentials ──────────────────────────────────────────────────────
--
-- One row per enrolled authenticator (a YubiKey, a Touch ID sensor, a
-- Windows Hello profile). `public_key` is stored base64url as TEXT rather
-- than bytea deliberately: nothing in SQL ever looks inside it, and
-- PostgREST's bytea round-trip (`\x`-hex strings in both directions) is a
-- silent corruption risk for a value that must survive byte-exact or the
-- key stops working. It is a public key — there is nothing to protect
-- here beyond integrity.
--
-- `credential_id` is globally unique, not unique-per-user: the same
-- physical key must not be registerable on two accounts, or "something
-- you have" stops distinguishing anybody.
create table if not exists public.webauthn_credentials (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  sign_count bigint not null default 0,
  transports text[],
  friendly_name text,
  aaguid text,
  device_type text,
  backed_up boolean,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists webauthn_credentials_user_idx
  on public.webauthn_credentials (user_id);

alter table public.webauthn_credentials enable row level security;

-- Readable by its owner (the account page lists the keys, and the login
-- challenge page asks "do I have any?"). Writes have no policy at all and
-- are revoked explicitly: every insert/update/delete goes through the
-- service role in a server action that has already verified a ceremony.
-- A client that could insert its own credential row would be able to
-- enrol a factor without ever touching an authenticator.
drop policy if exists webauthn_credentials_select_own on public.webauthn_credentials;
create policy webauthn_credentials_select_own on public.webauthn_credentials
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete on public.webauthn_credentials from authenticated, anon;

-- ─── Challenges ───────────────────────────────────────────────────────
--
-- A WebAuthn challenge is the anti-replay nonce: the authenticator signs
-- it, and the server must confirm it issued that exact value, once, to
-- this user, for this ceremony, recently. Holding it server-side (rather
-- than in a cookie the browser could hand back unchanged) is what makes
-- "once" enforceable — consumption is a DELETE ... RETURNING, so two
-- concurrent attempts cannot both succeed.
--
-- Bound to session_id as well as user_id so a challenge issued to one
-- sign-in cannot be completed by another, and tagged with `kind` so a
-- registration challenge can never be replayed into an authentication
-- (both ceremonies only compare the challenge string, so nothing else
-- would notice the swap).
--
-- No RLS policies whatsoever, plus an explicit revoke: this table is
-- service-role-only in both directions. There is nothing here a client
-- needs to read, and reading it is the one thing that would matter.
create table if not exists public.webauthn_challenges (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  kind text not null check (kind in ('register', 'authenticate')),
  challenge text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes'
);

create index if not exists webauthn_challenges_owner_idx
  on public.webauthn_challenges (user_id, session_id, kind);
create index if not exists webauthn_challenges_expiry_idx
  on public.webauthn_challenges (expires_at);

alter table public.webauthn_challenges enable row level security;
revoke all on public.webauthn_challenges from authenticated, anon;

-- ─── Session verifications ────────────────────────────────────────────
--
-- The whole point of the migration: the row that says this session has
-- proven a key. Primary-keyed on session_id so a session has exactly one,
-- and re-verifying is an upsert rather than an accumulating log.
--
-- `method` separates the two ways a row gets written:
--
--   'webauthn' — a real authentication ceremony. Counts for everything,
--                including the 15-minute freshness window that guards
--                destructive actions and medical documents.
--
--   'register' — written when a key is *enrolled*. Needed so that adding
--                your first key doesn't bounce you to a challenge screen
--                two seconds later (enrolment does not elevate the
--                session the way GoTrue's TOTP verify does). It satisfies
--                "has this session been verified", but the application
--                gate never counts it as FRESH.
--
-- On that last point, precisely — an earlier version of this comment
-- overclaimed and it is worth being exact. The 'register' marker stops
-- enrolment from counting as a challenge BY ITSELF. It does not, on its
-- own, stop a stale session from enrolling an attacker-controlled key and
-- then authenticating with it, which would write a perfectly genuine
-- 'webauthn' row and restore freshness. What closes that is in the
-- application: enrolment requires a FRESH step-up (mfa-actions.ts,
-- requireEnrollmentStepUp). Both halves are needed; neither is sufficient.
create table if not exists public.mfa_session_verifications (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  method text not null default 'webauthn' check (method in ('webauthn', 'register')),
  verified_at timestamptz not null default now()
);

create index if not exists mfa_session_verifications_user_idx
  on public.mfa_session_verifications (user_id);

alter table public.mfa_session_verifications enable row level security;
revoke all on public.mfa_session_verifications from authenticated, anon;

-- ─── The gate itself ──────────────────────────────────────────────────
--
-- Replaces 0051's definition. `create or replace` keeps the signature,
-- owner and grants, so none of the fourteen restrictive policies that
-- call this — nor list_tree_changes — need to be touched.
--
-- Three ways to be satisfied, cheapest first:
--
--   1. The signed `aal2` claim. Native TOTP still works exactly as before.
--   2. A verification row for THIS session. The new path.
--   3. Nothing to satisfy: no native factor and no key. This is the
--      opt-in escape hatch 0051 already had, now also counting custom
--      credentials — so enrolling a key genuinely arms the gate, which
--      is the entire feature.
--
-- Behaviour with empty tables is identical to 0051: arm 2 is false, and
-- arm 3 collapses to `not exists(native factor)`, leaving
-- `aal2 or not exists(native factor)` — the old body verbatim.
--
-- On the session_id cast: a malformed claim would make `::uuid` raise,
-- and an exception inside a RESTRICTIVE policy is not a denial, it is a
-- 500 on every medical query in the project. So the cast sits inside a
-- CASE, which is the only construct that guarantees Postgres evaluates
-- the guard first (a plain `regex AND cast` is reorderable), and the
-- pattern is the exact uuid shape rather than a loose character class —
-- `------------------------------------` is 36 legal characters and
-- would still fail a cast.
--
-- Definer hygiene unchanged from 0051: search_path pinned to '' and
-- every reference schema-qualified.
create or replace function public.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with claim as (
    select
      coalesce(auth.jwt() ->> 'aal', 'aal1') as aal,
      case
        when (auth.jwt() ->> 'session_id') ~
             '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        then (auth.jwt() ->> 'session_id')::uuid
      end as session_id
  )
  select
    c.aal = 'aal2'
    or exists (
      select 1
      from public.mfa_session_verifications v
      where v.session_id = c.session_id
        and v.user_id = auth.uid()
    )
    or (
      not exists (
        select 1
        from auth.mfa_factors
        where user_id = auth.uid()
          and status = 'verified'
      )
      and not exists (
        select 1
        from public.webauthn_credentials
        where user_id = auth.uid()
      )
    )
  from claim c;
$$;

comment on function public.mfa_satisfied() is
  'True when the caller has no second factor at all (native or WebAuthn), or has one and this session has proven it — either via the aal2 claim (TOTP) or a session verification row (WebAuthn, 0056).';

revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

-- ─── State for the application gate ───────────────────────────────────
--
-- mfa_satisfied() answers yes/no, which is all a policy needs. The
-- application needs three facts: does this account hold a key at all
-- (i.e. is the gate armed), when was this session verified (for the
-- freshness window), and by which of the two methods above. Returning
-- them together keeps requireMfaStepUp at one round trip instead of
-- three, and keeps the service-role key out of a path that runs on
-- ordinary page loads.
--
-- Discloses only facts about auth.uid() — the caller themselves.
create or replace function public.mfa_gate_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with claim as (
    select
      case
        when (auth.jwt() ->> 'session_id') ~
             '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        then (auth.jwt() ->> 'session_id')::uuid
      end as session_id
  ),
  verification as (
    select v.verified_at, v.method
    from public.mfa_session_verifications v
    join claim c on v.session_id = c.session_id
    where v.user_id = auth.uid()
  )
  select jsonb_build_object(
    'has_custom_credential',
      exists (
        select 1
        from public.webauthn_credentials
        where user_id = auth.uid()
      ),
    'session_verified_at',
      (select extract(epoch from verified_at)::bigint from verification),
    'session_verified_method',
      (select method from verification)
  );
$$;

comment on function public.mfa_gate_state() is
  'Per-session MFA facts for the application gate: whether this account holds a WebAuthn credential, and when/how the current session was verified (0056).';

revoke all on function public.mfa_gate_state() from public, anon;
grant execute on function public.mfa_gate_state() to authenticated;

-- ─── Retention ────────────────────────────────────────────────────────
--
-- Additive redefinition of 0049's version (itself additive over 0040 and
-- 0011); the existing body is reproduced verbatim so the daily pg_cron
-- job keeps doing everything it did before.
--
-- Two new sweeps:
--
--   * Spent and abandoned challenges. They are single-use and expire in
--     five minutes; an hour is generous and keeps the table from growing
--     without bound if a purge run is ever missed.
--
--   * Verification rows whose session no longer exists. Signing out
--     deletes the auth.sessions row but cannot reach into this table, so
--     without this the row lingers. It is not an exposure — presenting it
--     still requires a signed, unexpired token for that same session, the
--     same residual as the `aal2` claim itself, and signOutAction deletes
--     the row directly on the way out — but leaving dead rows keyed to
--     dead sessions is not a state worth keeping.
--
-- Guarded on auth.sessions existing so the offline PG16 harness (which
-- stubs the auth schema by hand) can still run the rest of the function.
-- plpgsql plans statements lazily, so the branch is never planned when
-- the table is absent.
create or replace function purge_old_audit_rows()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Purge rows that have been restored and are older than 90 days.
  -- (They are no longer actionable; the person is back in the tree.)
  delete from deletion_audit
  where restored_at is not null
    and restored_at < now() - interval '90 days'
    and not exists (
      select 1
      from deletion_audit_medical dam
      join lateral jsonb_array_elements(dam.documents_snapshot) as doc on true
      where dam.audit_id = deletion_audit.id
        and not exists (
          select 1 from medical_documents md
          where md.storage_path = doc ->> 'storage_path'
        )
    );

  -- Per-tree safety cap: keep only the 500 most recent unrestored rows.
  -- Normal use produces far fewer rows; this guards against runaway scripts.
  delete from deletion_audit
  where id in (
    select id
    from (
      select id,
             row_number() over (partition by tree_id order by deleted_at desc) as rn
      from deletion_audit
      where restored_at is null
    ) ranked
    where rn > 500
  )
  and not exists (
    select 1 from deletion_audit_medical dam
    where dam.audit_id = deletion_audit.id
      and jsonb_array_length(dam.documents_snapshot) > 0
  );

  -- Auth/security events: keep one year.
  delete from auth_events_audit
  where created_at < now() - interval '365 days';

  -- Spent and abandoned WebAuthn challenges (0056).
  delete from public.webauthn_challenges
  where created_at < now() - interval '1 hour';

  -- Session verifications belonging to sessions that no longer exist (0056).
  if to_regclass('auth.sessions') is not null then
    delete from public.mfa_session_verifications
    where not exists (
      select 1
      from auth.sessions s
      where s.id = mfa_session_verifications.session_id
    );
  end if;
end;
$$;

revoke all on function purge_old_audit_rows() from public, anon, authenticated;
grant execute on function purge_old_audit_rows() to service_role;

commit;
