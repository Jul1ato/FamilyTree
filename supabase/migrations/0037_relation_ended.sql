-- Mark a partner relationship as ended (divorce/separation) without
-- ever deleting the relation row — data preservation is absolute.
--
-- Grandpa Tjeerd's feedback: on the "van Beeken" side, multiple people
-- divorced, remarried, and had children with the new partner. The app
-- had no way to record "this marriage ended" short of deleting the
-- partner edge, which would destroy the historical relationship. This
-- migration adds three columns to `relations` (mirrors the marriage_*
-- columns from 0021):
--   - is_ended:      boolean flag, flipped on/off, never a row delete
--   - end_date_raw:  Haza-encoded end date (manual entry uses plain
--                    "YYYY" or "DD-MM-YYYY", decoded the same way)
--   - end_date:      decoded end date, kept in sync by trigger
--
-- Backfill: ~78 imported HZB divorces exist only as life_events rows
-- (kind='divorce', linked via relation_id) that the frontend never
-- surfaced. We flip is_ended for every relation with such an event and
-- copy its date across so the badge shows up immediately, without
-- needing a re-import.
--
-- get_tree_payload_slim grows from a 5-slot to a 6-slot relation
-- tuple. Existing cached 5-tuples on clients read slot 5 as
-- `undefined`, which the frontend treats identically to `null` (not
-- ended) — same forward-compatible pattern as the 3->5 slot growth in
-- 0021.

begin;

-- ─── Schema: ended columns ─────────────────────────────────────────────

alter table relations
  add column if not exists is_ended boolean not null default false,
  add column if not exists end_date text,
  add column if not exists end_date_raw text;

-- ─── Trigger: keep end_date in sync with end_date_raw ──────────────────
--
-- Extends sync_relation_decoded_date (0021) rather than adding a
-- second trigger, so both date columns stay in lockstep on the same
-- INSERT/UPDATE pass.

create or replace function sync_relation_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.marriage_date_raw is distinct from old.marriage_date_raw then
    new.marriage_date := decode_haza_date(new.marriage_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.end_date_raw is distinct from old.end_date_raw then
    new.end_date := decode_haza_date(new.end_date_raw);
  end if;
  return new;
end;
$$;

-- ─── Backfill: derive is_ended/end_date from imported divorce events ───
--
-- Idempotent — safe to re-run. Only touches relations with a linked
-- divorce life_event; everything else keeps is_ended = false.

update relations r
set is_ended = true
from life_events e
where e.relation_id = r.id
  and e.kind = 'divorce';

with earliest_divorce as (
  select distinct on (e.relation_id)
    e.relation_id,
    e.event_date_raw,
    e.event_date
  from life_events e
  where e.kind = 'divorce'
    and e.relation_id is not null
  order by e.relation_id, e.event_date asc nulls last, e.source_id asc
)
update relations r
set end_date_raw = d.event_date_raw
from earliest_divorce d
where d.relation_id = r.id
  and r.end_date_raw is null
  and d.event_date_raw is not null;

-- Fallback: a handful of divorce events may carry only a decoded date
-- with no raw encoding (or one the trigger can't decode) — copy the
-- decoded value across directly so the badge still shows a year.
with earliest_divorce as (
  select distinct on (e.relation_id)
    e.relation_id,
    e.event_date
  from life_events e
  where e.kind = 'divorce'
    and e.relation_id is not null
  order by e.relation_id, e.event_date asc nulls last, e.source_id asc
)
update relations r
set end_date = d.event_date
from earliest_divorce d
where d.relation_id = r.id
  and r.end_date is null
  and d.event_date is not null;

-- ─── Payload RPC: ship the ended flag on every relation tuple ──────────
--
-- Copied verbatim from 0021 (same signature, so `create or replace`
-- swaps the body without a drop) plus one new trailing slot. Non-
-- partner kinds and non-ended partners emit null there; an ended
-- partner with no known date emits '' so the client can distinguish
-- "ended, date unknown" from "not ended".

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
            end
          )
        )
        from relations r
        left join places mp on mp.id = r.marriage_place_id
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
