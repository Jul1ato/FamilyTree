-- Extend get_person_events with the round-trip fields the drawer's
-- edit form needs: updated_at (compare-and-set), the raw date strings
-- (the decode trigger derives event_date from event_date_raw, so the
-- form has to round-trip the raw form, not the decoded one), place_id
-- (so the form knows whether the resolved place is a real FK or the
-- text fallback), and person_id (explicit so the client doesn't have
-- to thread it separately).
--
-- No table / RLS / trigger changes — life_events_write already gates
-- writes on can_write_tree, the existing decode trigger handles raw →
-- decoded date sync on every UPDATE, and life_events_updated_at keeps
-- updated_at fresh.

begin;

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
        'id',              e.id,
        'personId',        e.person_id,
        'kind',            e.kind::text,
        'eventDate',       e.event_date,
        'eventDateRaw',    e.event_date_raw,
        'eventDateEnd',    e.event_date_end,
        'eventDateEndRaw', e.event_date_end_raw,
        'placeId',         e.place_id,
        'placeName',       pl.name,
        'placeText',       nullif(e.place_text, ''),
        'area',            nullif(e.area, ''),
        'houseNumber',     nullif(e.house_number, ''),
        'profession',      nullif(e.profession, ''),
        'residence',       nullif(e.residence, ''),
        'specification',   nullif(e.specification, ''),
        'ageAtEvent',      e.age_at_event,
        'isPrimary',       e.is_primary,
        'info',            nullif(e.info, ''),
        'updatedAt',       e.updated_at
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
