-- Medical conditions — user-entered health records per person, used to
-- build an ancestor health report (hereditary trend spotting, not
-- medical advice).
--
-- Template: 0023_life_events.sql, minus the import-only machinery (no
-- source_id, no place FK, no decode-on-write trigger) — this data
-- never comes from HZB import, it's purely user-entered.

begin;

-- ─── Category enum ──────────────────────────────────────────────────

create type medical_category as enum (
  'cardiovascular',
  'cancer',
  'metabolic',
  'neurological',
  'mental_health',
  'autoimmune',
  'respiratory',
  'genetic',
  'other'
);

-- ─── medical_conditions table ─────────────────────────────────────────

-- Composite FK target: guarantees at the DB level that person_id
-- belongs to tree_id, so a crafted write can never attach medical data
-- to a person from another tree. persons.id is already unique, so this
-- index adds no new uniqueness constraint in practice.
alter table persons add constraint persons_id_tree_unique unique (id, tree_id);

create table medical_conditions (
  id             uuid primary key default uuid_generate_v4(),
  tree_id        uuid not null references trees(id) on delete cascade,
  person_id      uuid not null,
  foreign key (person_id, tree_id)
    references persons(id, tree_id) on delete cascade,
  category       medical_category not null,
  condition_name text not null default '',
  onset_age      int check (onset_age is null or onset_age between 0 and 150),
  onset_date     text check (onset_date is null or onset_date ~ '^\d{4}(-\d{2}){0,2}$'),
  notes          text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index medical_conditions_tree_person_idx
  on medical_conditions (tree_id, person_id);
create index medical_conditions_tree_category_idx
  on medical_conditions (tree_id, category);

-- ─── RLS — same tenant pattern as persons/life_events ──────────────────

alter table medical_conditions enable row level security;

create policy medical_conditions_select on medical_conditions for select
  using (is_tree_member(tree_id));

create policy medical_conditions_write on medical_conditions for all
  using (can_write_tree(tree_id))
  with check (can_write_tree(tree_id));

-- ─── updated_at trigger ────────────────────────────────────────────────

create trigger medical_conditions_updated_at
  before update on medical_conditions
  for each row execute function set_updated_at();

-- ─── Per-person fetch RPC for the drawer's Medical section ─────────────
--
-- Security invoker — the caller's RLS gates access. A non-member gets
-- an empty array (medical_conditions_select blocks them).

create or replace function get_person_medical_conditions(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'id',            c.id,
        'category',      c.category::text,
        'conditionName', c.condition_name,
        'onsetAge',      c.onset_age,
        'onsetDate',     c.onset_date,
        'notes',         nullif(c.notes, ''),
        'updatedAt',     c.updated_at
      )
      order by c.onset_date asc nulls last, c.created_at asc
    ),
    '[]'::json
  )
  from medical_conditions c
  where c.person_id = p_person_id;
$$;

-- ─── Tree-wide fetch RPC for the ancestor health report ────────────────
--
-- Same shape plus personId, shaped server-side so the report page can
-- fetch everything in one round-trip and filter client-side against
-- the ancestor set it already has from the tree payload.

create or replace function get_tree_medical_conditions(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'id',            c.id,
        'personId',      c.person_id,
        'category',      c.category::text,
        'conditionName', c.condition_name,
        'onsetAge',      c.onset_age,
        'onsetDate',     c.onset_date,
        'notes',         nullif(c.notes, ''),
        'updatedAt',     c.updated_at
      )
      order by c.onset_date asc nulls last, c.created_at asc
    ),
    '[]'::json
  )
  from medical_conditions c
  where c.tree_id = p_tree_id;
$$;

commit;
