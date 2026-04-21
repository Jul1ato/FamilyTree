-- Family tree app — initial schema.
-- Multi-tenant: every domain table is scoped by `tree_id` and protected
-- by RLS policies that require the caller to be a member of that tree.
-- Auth is handled by Supabase (auth.users, auth.uid()).

begin;

create extension if not exists "uuid-ossp";
create extension if not exists pg_trgm;
create extension if not exists btree_gin;  -- so gin indexes can mix uuid (btree) + text (trgm)
create extension if not exists citext;

-- ─── Enums ─────────────────────────────────────────────────────────────

create type tree_role as enum ('owner', 'editor', 'viewer');

-- Relation kinds match the hzb-parser canonical types:
--   partner       = married or unmarried partner (RELATIE 1, 2, 11, 12)
--   parent_child  = person1 is child of person2 (RELATIE 3)
--   lives_with    = cohabiting, non-partner (RELATIE 9)
--   other         = escape hatch for future Haza codes
create type relation_kind as enum ('partner', 'parent_child', 'lives_with', 'other');

create type gender as enum ('M', 'V', 'X'); -- X = unknown / non-binary

create type import_status as enum ('pending', 'running', 'succeeded', 'failed');

-- ─── Trees & membership ────────────────────────────────────────────────

create table trees (
  id          uuid primary key default uuid_generate_v4(),
  name        text not null,
  owner_id    uuid not null references auth.users(id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table memberships (
  tree_id   uuid not null references trees(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      tree_role not null default 'viewer',
  added_at  timestamptz not null default now(),
  primary key (tree_id, user_id)
);

create index memberships_user_idx on memberships(user_id);

-- Owner is always a member with role 'owner'. Enforced by a trigger so
-- RLS works immediately after tree creation.
create or replace function ensure_owner_membership()
returns trigger language plpgsql as $$
begin
  insert into memberships (tree_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (tree_id, user_id) do update set role = 'owner';
  return new;
end $$;

create trigger trees_ensure_owner_membership
  after insert on trees
  for each row execute function ensure_owner_membership();

-- ─── Helpers for RLS ───────────────────────────────────────────────────

create or replace function is_tree_member(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships
    where tree_id = t and user_id = auth.uid()
  );
$$;

create or replace function tree_role_for(t uuid)
returns tree_role language sql stable security definer set search_path = public as $$
  select role from memberships
  where tree_id = t and user_id = auth.uid();
$$;

create or replace function can_write_tree(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select tree_role_for(t) in ('owner', 'editor');
$$;

-- ─── Places ────────────────────────────────────────────────────────────

create table places (
  id        uuid primary key default uuid_generate_v4(),
  tree_id   uuid not null references trees(id) on delete cascade,
  source_id integer, -- original Haza PLAATSEN.ID, null for user-added
  name      text not null,
  lat       double precision,
  lng       double precision,
  created_at timestamptz not null default now(),
  unique (tree_id, source_id)
);

create index places_tree_idx on places(tree_id);
create index places_tree_name_trgm on places using gin (tree_id, name gin_trgm_ops);

-- ─── Persons ───────────────────────────────────────────────────────────

create table persons (
  id             uuid primary key default uuid_generate_v4(),
  tree_id        uuid not null references trees(id) on delete cascade,
  source_id      integer,                 -- original Haza PERSOON.ID
  name           text not null default '',
  first_name     text not null default '',
  middle_name    text not null default '',
  surname        text not null default '',
  nickname       text not null default '',
  gender         gender,
  birth_date     text,                    -- ISO YYYY[-MM[-DD]] when decoded
  birth_date_raw text,                    -- original Haza encoding preserved
  birth_place_id uuid references places(id) on delete set null,
  death_date     text,
  death_date_raw text,
  death_place_id uuid references places(id) on delete set null,
  alive          boolean,
  notes          text not null default '',
  is_placeholder boolean not null default false, -- N.N. flag from parser
  privacy        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tree_id, source_id)
);

create index persons_tree_idx on persons(tree_id);
create index persons_tree_source_idx on persons(tree_id, source_id);
-- Trigram search for the jump-to-person box in the tree UI (M6).
create index persons_tree_name_trgm on persons using gin (tree_id, name gin_trgm_ops);
create index persons_tree_surname_trgm on persons using gin (tree_id, surname gin_trgm_ops);

-- ─── Relations ─────────────────────────────────────────────────────────
--
-- For parent_child: person1 is the CHILD, person2 is the parent.
-- For partner / lives_with: the pair is symmetric; a single row is stored
-- and the UI treats it as undirected. We enforce (person1 < person2) for
-- symmetric kinds to prevent the kind of duplicate rows the hzb data had.
--
-- NOTE on the >2-parents quirk: the schema does NOT enforce "at most 2
-- parent_child edges per child" at the DB level. That is a real property
-- of the source data (unmerged duplicates) and we preserve it. M5/M6
-- handle capping at the renderer level; an editor-level mutation API can
-- optionally enforce the cap on new edits.

create table relations (
  id               uuid primary key default uuid_generate_v4(),
  tree_id          uuid not null references trees(id) on delete cascade,
  source_id        integer,                 -- original Haza RELATIE.ID
  person1_id       uuid not null references persons(id) on delete cascade,
  person2_id       uuid not null references persons(id) on delete cascade,
  kind             relation_kind not null,
  marriage_flag    boolean not null default false, -- HUWELIJK=H in source
  marriage_date    text,
  marriage_place_id uuid references places(id) on delete set null,
  notes            text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tree_id, source_id),
  check (person1_id <> person2_id),
  -- For parent_child the edge is directional (child → parent), so we
  -- dedupe on the exact pair. For the symmetric kinds we canonicalize so
  -- there's only ever one row per unordered pair.
  check (
    kind = 'parent_child'
    or kind = 'other'
    or person1_id < person2_id
  )
);

create index relations_tree_idx on relations(tree_id);
create index relations_tree_p1_idx on relations(tree_id, person1_id);
create index relations_tree_p2_idx on relations(tree_id, person2_id);

-- Prevent exact duplicate edges. For parent_child, same (p1, p2, kind).
-- For symmetric kinds the check above already forces p1<p2, so this
-- covers those too.
create unique index relations_tree_unique_edge
  on relations (tree_id, person1_id, person2_id, kind);

-- ─── Occupations ───────────────────────────────────────────────────────

create table occupations (
  id          uuid primary key default uuid_generate_v4(),
  tree_id     uuid not null references trees(id) on delete cascade,
  source_id   integer,
  person_id   uuid references persons(id) on delete cascade,
  title       text not null,
  period      text,
  created_at  timestamptz not null default now()
);

create index occupations_tree_person_idx on occupations(tree_id, person_id);

-- ─── Sources & citations ───────────────────────────────────────────────

create table sources (
  id          uuid primary key default uuid_generate_v4(),
  tree_id     uuid not null references trees(id) on delete cascade,
  source_id   integer,
  title       text not null default '',
  citation    text not null default '',
  created_at  timestamptz not null default now(),
  unique (tree_id, source_id)
);

create table person_sources (
  person_id  uuid not null references persons(id) on delete cascade,
  source_id  uuid not null references sources(id) on delete cascade,
  note       text not null default '',
  primary key (person_id, source_id)
);

-- ─── Import jobs ───────────────────────────────────────────────────────

create table import_jobs (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,
  created_by   uuid not null references auth.users(id) on delete set null,
  status       import_status not null default 'pending',
  file_path    text,                       -- storage path of uploaded .hzb
  stats        jsonb,                      -- parser QualityReport
  rejects_url  text,                       -- storage URL of rejects.jsonl
  error        text,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);

create index import_jobs_tree_idx on import_jobs(tree_id, created_at desc);

-- ─── updated_at trigger ────────────────────────────────────────────────

create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger trees_updated_at  before update on trees     for each row execute function set_updated_at();
create trigger persons_updated_at before update on persons  for each row execute function set_updated_at();
create trigger relations_updated_at before update on relations for each row execute function set_updated_at();

-- ─── RLS ───────────────────────────────────────────────────────────────

alter table trees           enable row level security;
alter table memberships     enable row level security;
alter table places          enable row level security;
alter table persons         enable row level security;
alter table relations       enable row level security;
alter table occupations     enable row level security;
alter table sources         enable row level security;
alter table person_sources  enable row level security;
alter table import_jobs     enable row level security;

-- trees: members can read; only owner can update/delete; any authenticated
-- user can create a tree (becomes owner via trigger).
create policy trees_select on trees for select
  using (is_tree_member(id));
create policy trees_insert on trees for insert
  with check (owner_id = auth.uid());
create policy trees_update on trees for update
  using (tree_role_for(id) = 'owner')
  with check (tree_role_for(id) = 'owner');
create policy trees_delete on trees for delete
  using (tree_role_for(id) = 'owner');

-- memberships: members can see the membership list of trees they belong to.
-- Owners can add/remove members.
create policy memberships_select on memberships for select
  using (is_tree_member(tree_id));
create policy memberships_write on memberships for all
  using (tree_role_for(tree_id) = 'owner')
  with check (tree_role_for(tree_id) = 'owner');

-- Generic tenant-scoped policies helper — emitted per table.
-- Read: any member. Write: editor or owner.
create policy places_select     on places     for select using (is_tree_member(tree_id));
create policy places_write      on places     for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

create policy persons_select    on persons    for select using (is_tree_member(tree_id));
create policy persons_write     on persons    for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

create policy relations_select  on relations  for select using (is_tree_member(tree_id));
create policy relations_write   on relations  for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

create policy occupations_select on occupations for select using (is_tree_member(tree_id));
create policy occupations_write  on occupations for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

create policy sources_select    on sources    for select using (is_tree_member(tree_id));
create policy sources_write     on sources    for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

-- person_sources piggybacks off the person's tree.
create policy person_sources_select on person_sources for select
  using (exists (select 1 from persons p where p.id = person_id and is_tree_member(p.tree_id)));
create policy person_sources_write on person_sources for all
  using (exists (select 1 from persons p where p.id = person_id and can_write_tree(p.tree_id)))
  with check (exists (select 1 from persons p where p.id = person_id and can_write_tree(p.tree_id)));

create policy import_jobs_select on import_jobs for select using (is_tree_member(tree_id));
create policy import_jobs_write  on import_jobs for all    using (can_write_tree(tree_id)) with check (can_write_tree(tree_id));

commit;
