-- Per-tree email settings — how often the two mailings go out, and to
-- which roles.
--
-- The digest (0050) and the story (0057) were both hardcoded: every
-- tree, every week, every member. That is one family's opinion baked
-- into the scheduler. A tree with four active editors may want a daily
-- digest; a tree that gets touched twice a year wants monthly or
-- nothing. And "everyone" is not always right either — a tree with
-- twenty viewers and two editors may want the change digest to go to
-- the people who actually edit.
--
-- Two levels of control, and they compose rather than compete:
--
--   * THIS table — the tree's owner/admin decides cadence and audience.
--   * profiles.digest_opt_out / story_opt_out (0050, 0057) — the member
--     decides whether they personally want it. Unchanged, and it always
--     wins: being in an addressed role does not re-subscribe anyone.
--
-- An absent row means the defaults below, which are exactly today's
-- behaviour. No backfill: every existing tree keeps getting a weekly
-- digest and a weekly story until somebody deliberately changes it.
--
-- The cadence itself lives in TypeScript (lib/digest/cadence.ts), not
-- here. The job already computes its window in the route; this table
-- only stores which of the five it should compute. What matters for
-- correctness is that every window is anchored to the calendar — the
-- (tree_id, period_end) unique keys on digest_runs/story_runs are what
-- stops a late or re-fired dispatch mailing the same period twice, and
-- they only work if the same period always computes the same end.

begin;

create table if not exists tree_email_settings (
  tree_id uuid primary key references trees(id) on delete cascade,

  -- 'off' is a real value rather than a nullable frequency: a tree that
  -- has switched its digest off should read as a decision somebody made,
  -- not as an absent row that a future default might quietly re-enable.
  digest_frequency text not null default 'weekly'
    check (digest_frequency in ('off', 'daily', 'weekly', 'biweekly', 'monthly')),

  -- No 'daily' for the story: one story is one Opus call per tree per
  -- locale, and a daily cadence would both cost real money and exhaust
  -- the pool of ancestors worth writing about within a fortnight.
  story_frequency text not null default 'weekly'
    check (story_frequency in ('off', 'weekly', 'biweekly', 'monthly')),

  -- Which membership roles are addressed. At least one, always: "send
  -- this to nobody" is expressible — and discoverable — as frequency
  -- 'off', and an empty array would be a second, silent way to say the
  -- same thing that reads on the settings page as "on".
  --
  -- The upper bound is headroom for future roles, not a real limit;
  -- tree_role has four values today.
  digest_roles tree_role[] not null default '{owner,admin,editor,viewer}'::tree_role[]
    check (cardinality(digest_roles) between 1 and 8),
  story_roles tree_role[] not null default '{owner,admin,editor,viewer}'::tree_role[]
    check (cardinality(story_roles) between 1 and 8),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger tree_email_settings_updated_at
  before update on tree_email_settings
  for each row execute function set_updated_at();

-- ─── RLS ───────────────────────────────────────────────────────────────
--
-- Split per command, never `for all`. A `for all` policy also grants
-- SELECT, so a single write policy here would silently be the read
-- policy too — see the same split in 0026 and 0047.
--
-- Read: any member. Which day the family's digest lands on is not a
-- secret from the family, and the settings page needs it before it knows
-- whether the viewer may edit.
--
-- Write: owner/admin. can_manage_privacy (0017) is exactly that
-- predicate. Reusing it rather than minting a synonym keeps one
-- definition of "owner or admin" in the schema — the name is about its
-- first caller, not a claim that this table is privacy data.
--
-- No delete policy on purpose: an absent row means defaults, so
-- "reset to default" is an update, and a member who deleted the row
-- would be silently re-enabling mailings the tree had switched off.

alter table tree_email_settings enable row level security;

create policy tree_email_settings_select on tree_email_settings
  for select using (is_tree_member(tree_id));

create policy tree_email_settings_insert on tree_email_settings
  for insert with check (can_manage_privacy(tree_id));

create policy tree_email_settings_update on tree_email_settings
  for update using (can_manage_privacy(tree_id))
  with check (can_manage_privacy(tree_id));

revoke all on tree_email_settings from anon;
grant select, insert, update on tree_email_settings to authenticated;

-- The crons read this table and never write it: a job that repaired its
-- own settings row would be deciding for the family.
grant select on tree_email_settings to service_role;

commit;
