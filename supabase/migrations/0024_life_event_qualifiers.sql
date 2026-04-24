-- Phase D: add the remaining VERMELDING columns we'd been dropping.
--
-- Population audit against the sample .hzb file:
--   DATUM_2 (end-date)   → 1,910 events (25%) carry a date range
--   HOOFD_BEROEP/WOONPL. → 3,939 events (52%) flagged primary
--   SPECIFICATIE_1       →   632 events ( 8%) qualifier — baptism
--                             denomination, divorce court, …
--   OMGEVING             →     7 events — street / locale
--   NUMMER               →     6 events — house number
--
-- The zero-populated VERMELDING columns in this source (NADERE,
-- AANDUIDING, LATITUDE/LONGITUDE, AANKOMST, DEEL, AANTAL, BEDRAG,
-- KOHIERREGEL, BOEKNR, OBJECTNR, *_TEKST overrides, HUIS, NAAM_FMT,
-- IDSTAT) are not added — empty columns are dead weight. They can be
-- introduced later if a future import actually contains values.

begin;

alter table life_events
  add column if not exists event_date_end      text,
  add column if not exists event_date_end_raw  text,
  add column if not exists specification       text not null default '',
  add column if not exists area                text not null default '',
  add column if not exists house_number        text not null default '',
  add column if not exists is_primary          boolean not null default false;

-- Keep event_date_end in sync with event_date_end_raw the same way
-- event_date tracks event_date_raw (trigger from migration 0023).
-- Rewriting the existing function to also handle the end-date column
-- keeps the behavior in a single place.

create or replace function sync_life_event_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.event_date_raw is distinct from old.event_date_raw then
    new.event_date := decode_haza_date(new.event_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.event_date_end_raw is distinct from old.event_date_end_raw then
    new.event_date_end := decode_haza_date(new.event_date_end_raw);
  end if;
  return new;
end;
$$;

-- Extend get_person_events to return the new fields. Keeping the tuple
-- shape uniform (every key always present, null/default when unset)
-- means the drawer doesn't need guard clauses.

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
        'id',            e.id,
        'kind',          e.kind::text,
        'eventDate',     e.event_date,
        'eventDateEnd',  e.event_date_end,
        'placeName',     pl.name,
        'placeText',     nullif(e.place_text, ''),
        'area',          nullif(e.area, ''),
        'houseNumber',   nullif(e.house_number, ''),
        'profession',    nullif(e.profession, ''),
        'residence',     nullif(e.residence, ''),
        'specification', nullif(e.specification, ''),
        'ageAtEvent',    e.age_at_event,
        'isPrimary',     e.is_primary,
        'info',          nullif(e.info, '')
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
