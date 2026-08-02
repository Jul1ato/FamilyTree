-- Surface relation-linked life events on the person timeline.
--
-- life_events has carried a relation_id since 0023, and the importer has
-- been writing it all along: in the real backup that is 78 divorces, 108
-- church weddings, 72 sets of marriage banns and 29 marriage witnesses.
-- None of it was ever reachable, because get_person_events only ever
-- looked at `person_id`. Grandpa Tjeerd went hunting for the divorce
-- details he had entered in Haza and concluded the app had lost them.
--
-- This re-emits the RPC as a union of:
--   - events linked directly to the person (unchanged), and
--   - events linked to a relation the person is part of.
--
-- Relation-linked rows additionally carry `relationId` plus the other
-- partner's id and name, so the drawer can render "met Annette" and
-- route edits to the relation editor instead of the event form.
--
-- Privacy: the other partner may be hidden (0017). Mirroring 0041, such
-- rows are dropped unless the caller can_manage_privacy() — otherwise a
-- viewer would learn a hidden person's name from a divorce row.
--
-- No table, RLS or trigger changes.

begin;

create or replace function get_person_events(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with me as (
    select p.id, p.tree_id
    from persons p
    where p.id = p_person_id
  ),
  privileged as (
    select coalesce((select can_manage_privacy(m.tree_id) from me m), false) as ok
  ),
  visible_events as (
    select
      e.id, e.person_id, e.kind, e.event_date, e.event_date_raw,
      e.event_date_end, e.event_date_end_raw, e.place_id, e.place_text,
      e.area, e.house_number, e.profession, e.residence, e.specification,
      e.age_at_event, e.is_primary, e.info, e.updated_at, e.source_id,
      null::uuid as relation_id,
      null::uuid as other_person_id,
      null::text as other_person_name
    from life_events e
    where e.person_id = p_person_id

    union all

    select
      e.id, e.person_id, e.kind, e.event_date, e.event_date_raw,
      e.event_date_end, e.event_date_end_raw, e.place_id, e.place_text,
      e.area, e.house_number, e.profession, e.residence, e.specification,
      e.age_at_event, e.is_primary, e.info, e.updated_at, e.source_id,
      e.relation_id,
      other.id,
      other.name
    from life_events e
    join relations r on r.id = e.relation_id
    join persons other
      on other.id = case
                      when r.person1_id = p_person_id then r.person2_id
                      else r.person1_id
                    end
    cross join privileged pv
    where e.relation_id is not null
      and (r.person1_id = p_person_id or r.person2_id = p_person_id)
      -- Belt and braces: an event that is BOTH person-linked to this
      -- person and relation-linked would otherwise appear twice.
      and e.person_id is distinct from p_person_id
      and (pv.ok or not other.hidden)
  )
  select coalesce(
    json_agg(
      json_build_object(
        'id',                      e.id,
        'personId',                e.person_id,
        'kind',                    e.kind::text,
        'eventDate',               e.event_date,
        'eventDateRaw',            e.event_date_raw,
        'eventDateEnd',            e.event_date_end,
        'eventDateEndRaw',         e.event_date_end_raw,
        'placeId',                 e.place_id,
        'placeName',               pl.name,
        'placeText',               nullif(e.place_text, ''),
        'area',                    nullif(e.area, ''),
        'houseNumber',             nullif(e.house_number, ''),
        'profession',              nullif(e.profession, ''),
        'residence',               nullif(e.residence, ''),
        'specification',           nullif(e.specification, ''),
        'ageAtEvent',              e.age_at_event,
        'isPrimary',               e.is_primary,
        'info',                    nullif(e.info, ''),
        'relationId',              e.relation_id,
        'relationOtherPersonId',   e.other_person_id,
        'relationOtherPersonName', e.other_person_name,
        'updatedAt',               e.updated_at
      )
      order by e.event_date asc nulls last, e.source_id asc
    ),
    '[]'::json
  )
  from visible_events e
  left join places pl on pl.id = e.place_id;
$$;

commit;
