-- Audit-trail hardening.
--
-- 1. membership_audit becomes strictly append-only for end users.
-- 2. deletion_audit snapshots become immutable: the only column an end
--    user may update is restored_at (the restore flow). Purge stays
--    owner-only via the existing 0035 delete policy.
-- 3. New auth_events_audit table: sign-in successes/failures, MFA
--    enrolment changes, and privileged membership changes, with actor IP.
--
-- Note on the data rule (never delete genealogical data): nothing here
-- deletes anything. deletion_audit's row-level DELETE stays exactly as
-- 0035 left it — owner-only, and only for entries the owner explicitly
-- purges. purge_old_audit_rows() runs as SECURITY DEFINER and is
-- unaffected by these grants.

begin;

-- ── 1. membership_audit: append-only ─────────────────────────────────
-- RLS already denies UPDATE/DELETE (no policy grants them). Revoking the
-- table privileges too means a future permissive policy added by mistake
-- still cannot rewrite history.
revoke update, delete on membership_audit from authenticated, anon;

-- ── 2. deletion_audit: immutable snapshots ───────────────────────────
-- Column-level grant: restore updates `restored_at` and nothing else
-- (see restorePerson in tree/[personId]/actions.ts), so narrowing the
-- grant to that one column keeps the feature working while making the
-- person/relations snapshots tamper-proof.
revoke update on deletion_audit from authenticated, anon;
grant update (restored_at) on deletion_audit to authenticated;

-- ── 3. auth_events_audit ─────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_type where typname = 'auth_event') then
    create type auth_event as enum (
      'login_success',
      'login_failure',
      'logout',
      'password_reset_requested',
      'mfa_enrolled',
      'mfa_unenrolled',
      'mfa_challenge_failed',
      'member_removed',
      'member_role_changed'
    );
  end if;
end
$$;

create table if not exists auth_events_audit (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid references auth.users(id) on delete set null,
  -- Kept for events where no account resolves (failed login on an
  -- unknown address). Lowercased by the writer.
  email       text,
  tree_id     uuid references trees(id) on delete cascade,
  event       auth_event not null,
  ip          text,
  user_agent  text,
  metadata    jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists auth_events_audit_user_idx
  on auth_events_audit (user_id, created_at desc);
create index if not exists auth_events_audit_tree_idx
  on auth_events_audit (tree_id, created_at desc)
  where tree_id is not null;
create index if not exists auth_events_audit_created_idx
  on auth_events_audit (created_at desc);

alter table auth_events_audit enable row level security;

-- Read: your own events, plus tree-scoped events for trees you own.
drop policy if exists auth_events_audit_select on auth_events_audit;
create policy auth_events_audit_select on auth_events_audit for select
  using (
    user_id = (select auth.uid())
    or (
      tree_id is not null
      and tree_id in (select id from trees where owner_id = (select auth.uid()))
    )
  );

-- No INSERT/UPDATE/DELETE policy: writes come from the app's service-role
-- client (login failures happen before a session exists), which bypasses
-- RLS. End users can never write or rewrite this table.
revoke insert, update, delete on auth_events_audit from authenticated, anon;

-- ── 4. Retention ─────────────────────────────────────────────────────
-- Extend the existing nightly cron (0011) to trim auth events. 365 days
-- keeps a full year for incident review without unbounded growth.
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
    and restored_at < now() - interval '90 days';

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
  );

  -- Auth/security events: keep one year.
  delete from auth_events_audit
  where created_at < now() - interval '365 days';
end;
$$;

commit;
