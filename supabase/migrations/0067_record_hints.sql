-- Vondsten: a background record-finds engine over Open Archives.
--
-- Feature B (0059) already searches Open Archives on demand, from a
-- person's drawer, one Claude call at a time. This is the other half:
-- every night, for every deceased person nobody has looked up yet, the
-- app asks match.json — a keyless, deterministic, zero-AI-token endpoint
-- that answers "every record mentioning this name and birth year" — and
-- remembers what it finds. A member sees a badge, not a search box.
--
-- Three pieces, dark-launched (no UI reads this table yet — see the
-- rollout note in the plan):
--
--   1. record_hints — one row per (person, provider, external record).
--      The unique constraint is the whole safety story: once a hint is
--      dismissed, the row is a tombstone the nightly upsert can never
--      resurrect, and re-scanning a person costs nothing extra.
--
--   2. record_hint_scans — a per-person cursor, so the nightly job knows
--      who it has already asked and doesn't re-ask everyone every night.
--
--   3. list_hint_scan_candidates — the read path for a caller with no
--      identity, same shape and same reason as
--      list_tree_changes_for_digest (0050): the cron runs as service_role
--      and needs a definer function to pick candidates without a session
--      to check membership against.
--
-- Privacy inherits the app's absolutes unchanged: alive = false only
-- (never true, never null — "nobody said" fails closed), never hidden or
-- placeholder persons, and only a name and a birth year ever leave the
-- app (lib/records/hints.ts and the cron route are what enforce that on
-- the request side; this migration is what enforces it on the candidate
-- list). Nothing here writes to the tree — a hint is a pointer, and
-- accepting one goes through the same ReviewPlan/applyReviewPlan path
-- Feature B already uses, under the accepting member's own session.
--
-- Purely additive. Apply before deploying the code.

begin;

-- ─── record_hints ────────────────────────────────────────────────────

create table record_hints (
  id          uuid primary key default uuid_generate_v4(),
  tree_id     uuid not null references trees(id) on delete cascade,
  person_id   uuid not null references persons(id) on delete cascade,

  provider    text not null check (provider in ('openarch')),
  -- The provider's own stable id ("frl:0cd78bdf-…") — what the unique
  -- constraint below keys on, and what the resolve route re-fetches by.
  external_id text not null check (char_length(external_id) <= 200),
  url         text not null default '' check (char_length(url) <= 2048),

  -- What the cron saw in match.json, kept for transparency in the UI
  -- without a second round trip: matched_name, birth_year, eventtype,
  -- eventplace, sourcetype, archive. Never anything about a third party.
  summary     jsonb not null default '{}'::jsonb,
  score       smallint not null check (score between 0 and 100),

  status      text not null default 'new'
    check (status in ('new', 'accepted', 'dismissed')),
  found_at    timestamptz not null default now(),
  decided_at  timestamptz,
  -- set null, not cascade: a member who deletes their account should not
  -- take back a decision the tree has already acted on.
  decided_by  uuid references auth.users(id) on delete set null,
  -- Set when accepted and a citation was written. Mirrors record_scans'
  -- source_id (0059) — the same "this became real evidence" marker.
  source_id   uuid references sources(id) on delete set null,

  -- The dedup-forever guard. A dismissed row is a tombstone: the cron's
  -- upsert (onConflict person_id,provider,external_id,
  -- ignoreDuplicates:true) can never turn it back into a 'new' hint, and
  -- re-scanning a person after the 30-day cursor expires costs nothing —
  -- match.json returning the same record again just no-ops here.
  unique (person_id, provider, external_id)
);

-- The inbox and the badge counts, in the order they're actually queried.
create index record_hints_tree_status_idx
  on record_hints (tree_id, status, found_at desc);
-- Partial: only 'new' rows are ever counted per-person for a canvas
-- badge, and a partial index keeps that count off every accepted or
-- dismissed row a tree accumulates over time.
create index record_hints_tree_person_new_idx
  on record_hints (tree_id, person_id) where status = 'new';
-- The digest's window scan reads every status, not just 'new' — a week
-- in which three hints were accepted is still worth a line in the mail.
create index record_hints_tree_found_idx
  on record_hints (tree_id, found_at desc);

alter table record_hints enable row level security;

create policy record_hints_select on record_hints for select
  using (is_tree_member(tree_id));

-- Editors decide; decided_by must be the caller, so nobody's accept is
-- attributed to somebody else. No insert/delete policy: the cron writes
-- with the service role, and a dismissed row must survive to keep doing
-- its job as a tombstone — see the unique constraint above.
create policy record_hints_update on record_hints for update
  using (can_write_tree(tree_id))
  with check (
    can_write_tree(tree_id)
    and (decided_by is null or decided_by = (select auth.uid()))
  );

revoke all on record_hints from anon;
grant select on record_hints to authenticated;
-- Column-scoped: an editor may decide a hint, not rewrite what the cron
-- found or how it scored. Defense in depth alongside the RLS policy
-- above, same posture record_scans (0059) takes with its own columns.
grant update (status, decided_at, decided_by, source_id)
  on record_hints to authenticated;
grant select, insert, update on record_hints to service_role;

-- ─── record_hint_scans ─────────────────────────────────────────────────
--
-- One row per person, stamped AFTER that person's match.json call
-- completes — the reverse of digest_runs' before-the-send stamp (0050).
-- There the unique constraint on the ledger IS the duplicate guard, so
-- the row has to exist before the risk does. Here record_hints' own
-- unique constraint is that guard; this ledger exists only to skip
-- someone the last run already covered, and a crash between the call and
-- the stamp should cost a person one extra scan next run, never a
-- silently skipped one for the rest of the 30-day window.

create table record_hint_scans (
  person_id  uuid primary key references persons(id) on delete cascade,
  tree_id    uuid not null references trees(id) on delete cascade,
  scanned_at timestamptz not null default now(),
  hits_found integer not null default 0
);

create index record_hint_scans_tree_idx on record_hint_scans (tree_id);

-- Same posture as digest_runs (0050) and change_log (0047): RLS on, zero
-- policies, grants revoked from everyone but the service role. Which
-- persons the cron has already asked about is not any member's business,
-- and the only writer is the nightly job.
alter table record_hint_scans enable row level security;
revoke all on record_hint_scans from anon, authenticated;
grant select, insert, update on record_hint_scans to service_role;

-- ─── list_hint_scan_candidates ──────────────────────────────────────────
--
-- The read path for a caller with no identity — the cron has a
-- service-role connection, which is_tree_member resolves false for, so
-- it needs a definer function the same way list_tree_changes_for_digest
-- (0050) does. Every filter here is a privacy gate, not a convenience:
--
--   * alive = false, not "is distinct from true" — a person nobody has
--     recorded as deceased may be a living second cousin, and the app's
--     "nobody said" rule fails closed everywhere else it appears
--     (enrich/route.ts's `deceased()`, this is its SQL twin).
--   * not hidden, not is_placeholder — the same two exclusions the tree
--     payload itself applies.
--   * birth_date ~ '^\d{4}' — match.json takes a birth YEAR; a person
--     with no recorded birth year cannot be looked up by it at all.
--
-- Ordering: never-scanned first (so a person added yesterday gets a scan
-- tonight, not whenever the 30-day cursor happens to cycle back around),
-- newest-created first within that group, then stalest-scanned first
-- among those due for a rescan. The 30-day interval itself is enforced
-- in the WHERE clause, not just the ORDER BY — a person scanned
-- yesterday must never be a candidate at all, regardless of p_limit.

create or replace function list_hint_scan_candidates(
  p_tree_id uuid,
  p_limit   integer default 150
)
returns table (
  person_id   uuid,
  name        text,
  first_name  text,
  surname     text,
  birth_year  integer,
  birth_place text,
  death_place text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p.id,
    p.name,
    p.first_name,
    p.surname,
    substring(p.birth_date from '^\d{4}')::integer,
    bp.name,
    dp.name
  from persons p
  left join record_hint_scans s on s.person_id = p.id
  left join places bp on bp.id = p.birth_place_id
  left join places dp on dp.id = p.death_place_id
  where p.tree_id = p_tree_id
    and p.alive = false
    and not p.hidden
    and not p.is_placeholder
    and p.birth_date ~ '^\d{4}'
    and (p.name <> '' or p.first_name <> '' or p.surname <> '')
    and (s.scanned_at is null or s.scanned_at < now() - interval '30 days')
  order by
    case when s.scanned_at is null then 0 else 1 end,
    case when s.scanned_at is null then p.created_at end desc,
    case when s.scanned_at is not null then s.scanned_at end asc
  limit least(greatest(coalesce(p_limit, 150), 1), 500);
$$;

revoke all on function list_hint_scan_candidates(uuid, integer)
  from public, anon, authenticated;
grant execute on function list_hint_scan_candidates(uuid, integer)
  to service_role;

-- ─── tree_ai_settings.hints_enabled ─────────────────────────────────────
--
-- Defaults on: the same read-only-until-accepted, name+birthyear-only
-- privacy story the on-demand search already has, now running in the
-- background. A tree that wants it off can say so the moment Phase C
-- ships the toggle (AiModeMenu); until then this column is inert — the
-- cron route checks it, and nothing else reads it yet.

alter table tree_ai_settings
  add column if not exists hints_enabled boolean not null default true;

commit;
