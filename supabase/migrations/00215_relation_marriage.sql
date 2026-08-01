-- Surface marriage metadata (date, flag, place) on partner relationships.
--
-- Up to this migration, the relations table has stored marriage_flag
-- and a nominally-decoded marriage_date since 0001_init, but the
-- decoded column was always null because the TS parser's date stub
-- couldn't decode Haza packed integers — same bug that affected
-- persons before migrations 0018/0019. There's no marriage_date_raw
-- column yet, so unlike persons we can't backfill from existing data:
-- we have to re-import after adding the column.
--
-- This migration does three things:
--   1. Adds relations.marriage_date_raw for the raw Haza encoding.
--   2. Installs a BEFORE INSERT/UPDATE trigger that decodes _raw into
--      marriage_date via the existing decode_haza_date() helper from
--      migration 0018. Mirrors persons_sync_decoded_dates from 0018.
--   3. Extends get_tree_payload_slim so partner/lives_with relations
--      carry marriage_date + marriage_place_name alongside the
--      existing (p1, p2, kind) tuple. parent_child rows null-pad the
--      new slots so every tuple stays the same shape on the wire.
--
-- No one-time backfill — all existing marriage_date values are NULL
-- and there's no _raw source to decode from. Run the importer after
-- applying this migration to populate both _raw and (via the trigger)
-- the decoded column.

begin;

-- ─── Schema: raw date column ──────────────────────────────────────────

alter table relations
  add column if not exists marriage_date_raw text;

-- ─── Trigger: keep marriage_date in sync with marriage_date_raw ───────

create or replace function sync_relation_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.marriage_date_raw is distinct from old.marriage_date_raw then
    new.marriage_date := decode_haza_date(new.marriage_date_raw);
  end if;
  return new;
end;
$$;

drop trigger if exists relations_sync_decoded_date on relations;
create trigger relations_sync_decoded_date
  before insert or update on relations
  for each row execute function sync_relation_decoded_date();

-- ─── Payload RPC: ship marriage info on every relation tuple ──────────
--
-- Partner edges get a real marriage_date + marriage_place_name; other
-- kinds (parent_child, lives_with) emit nulls in those slots so the
-- downstream tuple shape is uniform. Keeping every tuple 5 elements
-- means consumers don't need per-kind branching.
--
-- LEFT JOIN places once for the partner-edge place lookup — same
-- pattern as the persons LEFT JOINs in 0020.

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
            case when r.kind = 'partner' then mp.name else null end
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
