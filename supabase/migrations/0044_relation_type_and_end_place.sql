-- Sophisticated partner relationships: a type per edge, plus a place for
-- the divorce/separation as well as a date.
--
-- Two things grandpa Tjeerd asked for:
--
--   1. "partner" is not a type. A couple can be married, married in
--      church, betrothed, partners, living together, in a LAT
--      relationship, or in an extramarital relationship. `relations`
--      now carries that as `relationship_type` (enum from 0043) with
--      `relationship_type_raw` preserving the exact source codes so an
--      audit can always trace a value back to the .hzb.
--
--   2. "Markeer als gescheiden…" only recorded an optional year. A
--      divorce is pronounced *somewhere* — usually a specific court —
--      and that is the detail he remembers. `end_place_id` /
--      `end_place_text` mirror the marriage_place_id / place_text pair
--      already used elsewhere: a real FK when the name resolves to a
--      row in `places`, free text otherwise.
--
-- `is_ended` stays orthogonal to the type: a divorced marriage is
-- `relationship_type = 'married'` AND `is_ended = true`. Nothing is ever
-- deleted to record an ending — that rule is unchanged from 0037.
--
-- NULL relationship_type means "never recorded" and is the only state
-- the enrichment tool is allowed to fill. 'other' is an explicit user
-- choice and is never overwritten.
--
-- get_tree_payload_slim grows from a 6-slot to an 8-slot relation tuple.
-- Clients holding cached 6-tuples read slots 6/7 as `undefined`, which
-- the frontend treats identically to `null` — the same forward-compatible
-- growth pattern as 3→5 (0021) and 5→6 (0037).

begin;

-- ─── Schema: type + end place ──────────────────────────────────────────

alter table relations
  add column if not exists relationship_type     partner_relationship_type,
  add column if not exists relationship_type_raw text,
  add column if not exists end_place_id          uuid references places(id) on delete set null,
  add column if not exists end_place_text        text not null default '';

-- ─── Backfill 1: marriage_flag implies a civil marriage ────────────────
--
-- Fill-only. Every partner row the importer already flagged as a
-- marriage (Haza HUWELIJK='H') is a civil marriage. Rows that already
-- carry a type — including a user-chosen 'other' — are left alone.

update relations r
set relationship_type = 'married'
where r.kind = 'partner'
  and r.marriage_flag
  and r.relationship_type is null;

-- ─── Backfill 2: divorce place from the imported divorce event ─────────
--
-- ~78 HZB divorces were imported as life_events (kind='divorce',
-- relation_id set) that no screen ever showed; 15 of them carry a place
-- and one names the court. 0037 lifted their dates onto the relation —
-- this does the same for the place, using the same distinct-on idiom so
-- a relation with several divorce rows picks the earliest one.
--
-- Fill-only and idempotent: a relation that already has an end place
-- keeps it.

with earliest_divorce as (
  select distinct on (e.relation_id)
    e.relation_id,
    e.place_id,
    e.place_text
  from life_events e
  where e.kind = 'divorce'
    and e.relation_id is not null
  order by e.relation_id, e.event_date asc nulls last, e.source_id asc
)
update relations r
set end_place_id = d.place_id
from earliest_divorce d
where d.relation_id = r.id
  and r.end_place_id is null
  and r.end_place_text = ''
  and d.place_id is not null;

with earliest_divorce as (
  select distinct on (e.relation_id)
    e.relation_id,
    e.place_id,
    e.place_text
  from life_events e
  where e.kind = 'divorce'
    and e.relation_id is not null
  order by e.relation_id, e.event_date asc nulls last, e.source_id asc
)
update relations r
set end_place_text = d.place_text
from earliest_divorce d
where d.relation_id = r.id
  and r.end_place_id is null
  and r.end_place_text = ''
  and coalesce(d.place_text, '') <> '';

-- ─── Payload RPC: two extra slots on every relation tuple ──────────────
--
-- Copied from 0037 (same signature, so `create or replace` swaps the
-- body without a drop) plus:
--   slot 6 — end place name, only for an ended partner relation
--   slot 7 — relationship_type as text, only for partner relations
--
-- Both emit null everywhere else. lives_with edges deliberately do NOT
-- get a type here: the client renders them from the kind alone, which
-- keeps the wire format free of a value that can never be edited.

create or replace function get_tree_payload_slim(
  p_tree_id uuid,
  p_include_hidden boolean default false
)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with effective as (
    select p_include_hidden and can_manage_privacy(p_tree_id) as include_hidden
  )
  select json_build_object(
    'persons',
    coalesce(
      (
        select json_agg(row_to_json(p))
        from (
          select
            persons.id,
            persons.name,
            persons.gender,
            persons.nickname,
            persons.first_name,
            persons.middle_name,
            persons.surname,
            persons.birth_date,
            persons.death_date,
            persons.alive,
            persons.is_placeholder,
            persons.avatar_path,
            persons.updated_at,
            persons.hidden,
            bp.name as birth_place_name,
            dp.name as death_place_name
          from persons
          left join places bp on bp.id = persons.birth_place_id
          left join places dp on dp.id = persons.death_place_id
          where persons.tree_id = p_tree_id
            and (
              (select include_hidden from effective)
              or not persons.hidden
            )
          order by persons.source_id asc nulls last
        ) p
      ),
      '[]'::json
    ),
    'relations',
    coalesce(
      (
        select json_agg(
          json_build_array(
            r.person1_id,
            r.person2_id,
            r.kind::text,
            case when r.kind = 'partner' then r.marriage_date else null end,
            case when r.kind = 'partner' then mp.name else null end,
            case
              when r.kind = 'partner' and r.is_ended
                then coalesce(r.end_date, '')
              else null
            end,
            case
              when r.kind = 'partner' and r.is_ended
                then nullif(coalesce(ep.name, r.end_place_text), '')
              else null
            end,
            case when r.kind = 'partner' then r.relationship_type::text else null end
          )
        )
        from relations r
        left join places mp on mp.id = r.marriage_place_id
        left join places ep on ep.id = r.end_place_id
        where r.tree_id = p_tree_id
          and r.kind in ('partner', 'parent_child', 'lives_with')
          and (
            (select include_hidden from effective)
            or (
              not exists (
                select 1 from persons p1
                where p1.id = r.person1_id and p1.hidden = true
              )
              and not exists (
                select 1 from persons p2
                where p2.id = r.person2_id and p2.hidden = true
              )
            )
          )
      ),
      '[]'::json
    )
  );
$$;

commit;
