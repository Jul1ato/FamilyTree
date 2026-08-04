-- Weekly AI story — a short, warm piece of writing about one ancestor,
-- by email, once a week.
--
-- The digest (0050) reports what the *living* did to the tree last week.
-- This is the opposite: nothing changed, and that is the point. A family
-- archive is only worth keeping if somebody reads it, and 13,000 rows is
-- not something anyone reads. One ancestor a week, written up properly,
-- is.
--
-- Two pieces here, both mirroring 0050 on purpose — the story cron is a
-- sibling of the digest cron and should fail the same ways:
--
--  1. profiles.story_opt_out — a second, independent switch. Somebody
--     who wants the change digest and not the stories (or the reverse)
--     must be able to say so without giving up both.
--
--  2. story_runs — the idempotency key, plus person_id. The digest only
--     had to answer "was this week sent?"; this one also has to answer
--     "who have we already written about?", or the same great-grandfather
--     turns up every Sunday.
--
-- No new read path is needed. get_tree_payload_slim (0044) is security
-- invoker, and its hidden filter is `p_include_hidden and
-- can_manage_privacy(...)` — under the cron's service-role connection
-- there is no auth.uid(), so can_manage_privacy() is false and hidden
-- persons stay out of the payload no matter what the caller passes. The
-- job passes false anyway.

begin;

-- ─── Opt-out ───────────────────────────────────────────────────────────
--
-- Default false, same reasoning as digest_opt_out: this is a private
-- family tree they asked to join, not a marketing list, and a feature
-- nobody is opted into is a feature nobody discovers. Every story email
-- carries a one-click unsubscribe, and profiles_self_update (0026)
-- already grants exactly the write the account toggle needs.

alter table profiles
  add column if not exists story_opt_out boolean not null default false;

-- ─── Idempotency ledger ────────────────────────────────────────────────
--
-- One row per (tree, week), keyed on period_end for the same reason as
-- digest_runs: the window is anchored to the calendar week, so a run
-- that fires hours late still computes the same key and is correctly
-- recognised as a duplicate.
--
-- person_id is the extra column. It is the memory that keeps the
-- rotation honest — the job excludes the last several weeks' subjects
-- when it picks. `on delete set null` rather than cascade: deleting a
-- person must not erase the record that a week was already sent, or the
-- next dispatch would mail that week again.

create table if not exists story_runs (
  id            uuid primary key default uuid_generate_v4(),
  tree_id       uuid not null references trees(id) on delete cascade,
  period_start  timestamptz not null,
  period_end    timestamptz not null,
  person_id     uuid references persons(id) on delete set null,
  sent_count    integer not null default 0,
  skipped_count integer not null default 0,
  created_at    timestamptz not null default now(),
  unique (tree_id, period_end)
);

create index if not exists story_runs_tree_idx
  on story_runs (tree_id, period_end desc);

-- Same posture as digest_runs (0050) and change_log (0047): RLS on, zero
-- policies, grants revoked. Which ancestor a family was told about is
-- not a secret, but who received the mail is, and the only writer is the
-- cron's service-role client.
alter table story_runs enable row level security;
revoke all on story_runs from authenticated, anon;

grant select, insert, update on story_runs to service_role;

-- ─── Explicit grant for the cron's read path ───────────────────────────
--
-- get_tree_payload_slim is called by the browser through PostgREST as
-- `authenticated`, and now also by the story cron as `service_role`.
-- Stating the second grant here rather than inheriting it from whatever
-- `alter default privileges` happened to be in force keeps the reason
-- next to the code that depends on it.

grant execute on function get_tree_payload_slim(uuid, boolean) to service_role;

commit;
