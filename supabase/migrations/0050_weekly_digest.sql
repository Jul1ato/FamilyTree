-- Weekly digest — "this week in your family tree", by email.
--
-- The change log (0047) answers "who changed what" for anyone who goes
-- looking. Nobody goes looking. A tree edited by four relatives across
-- two countries is only interesting if the news comes to you, so once a
-- week every member gets a short summary of what moved.
--
-- Three pieces here, none of which the feed needed:
--
--  1. profiles.digest_opt_out — a mailing list nobody can leave is spam,
--     and the unsubscribe link in the footer has to write somewhere.
--
--  2. digest_runs — the idempotency key. GitHub Actions is an at-least-
--     once scheduler: a re-run, a retry, or a hand-fired workflow_dispatch
--     must not mail the same week twice.
--
--  3. list_tree_changes_for_digest — the read path for a caller with no
--     auth.uid(). list_tree_changes raises 42501 in exactly that case
--     (it gates on is_tree_member, which resolves to false for a
--     service-role connection), so the cron cannot reuse it. This is a
--     deliberate second door, not a workaround: the membership check
--     moves out of SQL and into the job, which knows which member it is
--     about to write to.

begin;

-- ─── Opt-out ───────────────────────────────────────────────────────────
--
-- Default false: members are subscribed when the feature lands. This is
-- a private family tree they asked to join, not a marketing list, and a
-- digest nobody is opted into would simply never be read. The footer
-- link and the account toggle both flip this column, and profiles_self_
-- update (0026) already grants exactly the write we need.

alter table profiles
  add column if not exists digest_opt_out boolean not null default false;

-- ─── Idempotency ledger ────────────────────────────────────────────────
--
-- One row per (tree, week). The unique constraint is the lock: the job
-- inserts BEFORE it sends, and a zero-row insert means someone else has
-- this week covered.
--
-- period_end rather than period_start as the key half: the window is
-- computed from "now" truncated to a UTC day, so a run that fires late
-- (cron jitter is minutes, occasionally hours) still lands on the same
-- end-of-window and is correctly recognised as a duplicate.

create table if not exists digest_runs (
  id            uuid primary key default uuid_generate_v4(),
  tree_id       uuid not null references trees(id) on delete cascade,
  period_start  timestamptz not null,
  period_end    timestamptz not null,
  sent_count    integer not null default 0,
  skipped_count integer not null default 0,
  created_at    timestamptz not null default now(),
  unique (tree_id, period_end)
);

create index if not exists digest_runs_tree_idx
  on digest_runs (tree_id, period_end desc);

-- Same posture as change_log (0047): RLS on, zero policies, grants
-- revoked. Nothing about who received which email is any member's
-- business, and the only writer is the cron's service-role client.
alter table digest_runs enable row level security;
revoke all on digest_runs from authenticated, anon;

-- Explicit, for the same reason as the function grant at the bottom of
-- this file: the cron's ability to write its own ledger should be stated
-- here rather than inherited from whatever `alter default privileges`
-- happened to be in force when the table was created.
grant select, insert, update on digest_runs to service_role;

-- ─── Read path for a caller with no identity ───────────────────────────
--
-- A mirror of list_tree_changes (0049:678-790 holds the canonical body)
-- with three differences:
--
--   * p_privileged replaces can_manage_privacy(). The cron renders each
--     tree twice — once as an owner/admin would see it, once as everyone
--     else does — and picks per recipient. It cannot ask the database
--     "what may THIS member see" because it has no session to ask with.
--
--   * A time window instead of a keyset cursor, ascending, because a
--     digest reads forwards through a week rather than backwards from now.
--
--   * No membership check, and therefore no grant to anyone. `public` is
--     exposed through PostgREST, so an ungated SECURITY DEFINER function
--     that anon could reach would be a whole-history leak; the revoke
--     below is the only thing preventing that and must never be softened.
--
-- The duplicated filter is a real maintenance obligation — the same one
-- 0049 took on when it re-declared the function. Any future change to
-- who may see which row has to land in BOTH places.

create or replace function list_tree_changes_for_digest(
  p_tree_id    uuid,
  p_since      timestamptz,
  p_until      timestamptz,
  p_privileged boolean default false,
  p_limit      int default 500
)
returns table (
  id                  uuid,
  actor_id            uuid,
  actor_name          text,
  entity_type         text,
  entity_id           uuid,
  person_id           uuid,
  person_name         text,
  related_person_id   uuid,
  related_person_name text,
  entity_label        text,
  action              text,
  changes             jsonb,
  is_sensitive        boolean,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 500);
  v_priv  boolean := coalesce(p_privileged, false);
begin
  if p_since is null or p_until is null then
    raise exception 'list_tree_changes_for_digest needs both ends of the window'
      using errcode = '22023';
  end if;

  return query
  select
    cl.id,
    cl.actor_id,
    cl.actor_name,
    -- No is_self column on purpose. It is caller-relative, and this
    -- function has no caller — the digest names everyone in the third
    -- person rather than rendering the mail once per recipient.
    cl.entity_type,
    cl.entity_id,
    cl.person_id,
    cl.person_name,
    cl.related_person_id,
    cl.related_person_name,
    cl.entity_label,
    cl.action,
    case when cl.is_sensitive then null else cl.changes end,
    cl.is_sensitive,
    cl.created_at
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    -- Half-open, so consecutive weeks neither drop nor repeat a row
    -- that lands exactly on a boundary.
    and cl.created_at >= p_since
    and cl.created_at <  p_until
    -- Medical documents are owner/admin-only: unlike every other
    -- sensitive entry, the existence of the row is itself the secret.
    and (cl.entity_type <> 'medical_document' or v_priv)
    -- Hidden persons, both endpoints. coalesce(live, snapshot) for the
    -- same reason as 0047: the join misses once the person is deleted,
    -- and a bare p.hidden would then fail open.
    and (not coalesce(p.hidden, cl.person_hidden) or v_priv)
    and (not coalesce(p2.hidden, cl.related_person_hidden) or v_priv)
  order by cl.created_at asc, cl.id asc
  limit v_limit;
end;
$$;

-- Revoke first, then grant the one caller back explicitly. Relying on
-- Supabase's default privileges to have already granted service_role
-- would make the cron's access an accident of project setup rather than
-- something this file states; 0028 and 0039 grant to service_role the
-- same way for the same reason.
revoke all on function
  list_tree_changes_for_digest(uuid, timestamptz, timestamptz, boolean, int)
  from public, anon, authenticated;

grant execute on function
  list_tree_changes_for_digest(uuid, timestamptz, timestamptz, boolean, int)
  to service_role;

commit;
