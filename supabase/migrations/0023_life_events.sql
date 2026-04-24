-- Life events table — Phase C of the Haza ingestion plan.
--
-- Captures the VERMELDING table from the .hzb source, deduped against
-- facts already modeled elsewhere (birth/death on persons, marriage on
-- relations). Roughly 7,500 rows for the sample tree: 2,484 profession
-- changes, 2,373 residence moves, 1,707 baptisms, 499 burials, 180
-- marriage banns/church marriages, 78 divorces, 59 aliases, 59 origin
-- notes, 36 cremations, plus a small "other" bucket for rare SOORT
-- codes.
--
-- One row per event. Each event belongs to a person OR a relation (or
-- both — e.g. a divorce attaches to the relation, a baptism to the
-- person). Drawer Timeline reads via get_person_events RPC.
--
-- Dates are the same Haza packed-integer encoding used for persons and
-- relations; the BEFORE INSERT/UPDATE trigger decodes event_date_raw
-- into event_date using the existing decode_haza_date() function from
-- migration 0018.

begin;

-- ─── Event kind enum ──────────────────────────────────────────────────

create type event_kind as enum (
  'baptism',
  'burial',
  'cremation',
  'profession',
  'residence',
  'marriage_banns',
  'divorce',
  'witness_baptism',
  'alias',
  'origin',
  'other'
);

-- ─── life_events table ────────────────────────────────────────────────

create table life_events (
  id             uuid primary key default uuid_generate_v4(),
  tree_id        uuid not null references trees(id) on delete cascade,
  source_id      integer,          -- VERMELDING.ID, unique within a tree
  person_id      uuid references persons(id) on delete cascade,
  relation_id    uuid references relations(id) on delete cascade,
  kind           event_kind not null,
  event_date     text,
  event_date_raw text,
  place_id       uuid references places(id) on delete set null,
  place_text     text not null default '',
  profession     text not null default '',
  residence      text not null default '',
  age_at_event   int,
  info           text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tree_id, source_id),
  -- An event must attach to at least one of a person or a relation.
  check (person_id is not null or relation_id is not null)
);

create index life_events_tree_person_date_idx
  on life_events (tree_id, person_id, event_date);
create index life_events_tree_relation_date_idx
  on life_events (tree_id, relation_id, event_date);
create index life_events_tree_kind_idx
  on life_events (tree_id, kind);

-- ─── RLS — same tenant pattern as persons/relations ───────────────────

alter table life_events enable row level security;

create policy life_events_select on life_events for select
  using (is_tree_member(tree_id));

create policy life_events_write on life_events for all
  using (can_write_tree(tree_id))
  with check (can_write_tree(tree_id));

-- ─── Decode-on-write trigger (reuses decode_haza_date from 0018) ──────

create or replace function sync_life_event_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.event_date_raw is distinct from old.event_date_raw then
    new.event_date := decode_haza_date(new.event_date_raw);
  end if;
  return new;
end;
$$;

drop trigger if exists life_events_sync_decoded on life_events;
create trigger life_events_sync_decoded
  before insert or update on life_events
  for each row execute function sync_life_event_decoded_date();

-- ─── updated_at trigger ───────────────────────────────────────────────

create trigger life_events_updated_at
  before update on life_events
  for each row execute function set_updated_at();

-- ─── Per-person fetch RPC for the drawer timeline ─────────────────────
--
-- Returns an array ordered by event_date ascending (nulls last so
-- undated events sink to the bottom). Joined to places so the client
-- gets a resolved place_name without a second round-trip.
--
-- Security invoker — the caller's RLS gates access. A non-member gets
-- an empty array (life_events_select blocks them).

create or replace function get_person_events(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'id',          e.id,
        'kind',        e.kind::text,
        'eventDate',   e.event_date,
        'placeName',   pl.name,
        'placeText',   nullif(e.place_text, ''),
        'profession',  nullif(e.profession, ''),
        'residence',   nullif(e.residence, ''),
        'ageAtEvent',  e.age_at_event,
        'info',        nullif(e.info, '')
      )
      order by e.event_date asc nulls last, e.source_id asc
    ),
    '[]'::json
  )
  from life_events e
  left join places pl on pl.id = e.place_id
  where e.person_id = p_person_id;
$$;

commit;
