-- Ship birth/death place names as part of the slim tree payload so the
-- person drawer can render "Born in Rotterdam" / "Died in Hillegom"
-- without a second round-trip.
--
-- The persons table has had birth_place_id / death_place_id columns
-- since 0001_init, but the importer up to this point dropped the
-- parsed birthPlace / deathPlace strings on the floor. As of the
-- companion importer change, those columns are now populated from the
-- parser's place strings (resolved against the PLAATSEN master list,
-- with name-only fallback rows for freeform locales).
--
-- Only the names ship — not full place rows — because the drawer
-- doesn't need lat/lng yet. ~20 bytes per person on a 13k tree ≈ 260KB
-- extra on cold-load, well inside the slim-payload budget.
--
-- The previous version used `from persons, effective` (implicit cross
-- join) which worked but prevented joining `places` via LEFT JOIN on
-- the same FROM list. This version moves the include_hidden boolean
-- into a scalar subquery so LEFT JOINs on persons.birth_place_id /
-- death_place_id compose cleanly.

begin;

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
        select json_agg(json_build_array(person1_id, person2_id, kind::text))
        from relations r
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
