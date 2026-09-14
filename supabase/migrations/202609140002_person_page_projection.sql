-- Additive, caller-owned RLS projection for full-page person browsing.
-- Identical fields/visibility rules to get_tree_payload_slim; only the selected
-- person and direct relatives are sent. Editing explicitly loads the full graph.
begin;
create or replace function get_person_page_payload(
  p_tree_id uuid,
  p_person_id uuid,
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
            and persons.id in (
              select p_person_id
              union select person1_id from relations where tree_id=p_tree_id and person2_id=p_person_id
              union select person2_id from relations where tree_id=p_tree_id and person1_id=p_person_id
            )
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
          and (r.person1_id = p_person_id or r.person2_id = p_person_id)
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

revoke all on function get_person_page_payload(uuid, uuid, boolean) from public, anon;
grant execute on function get_person_page_payload(uuid, uuid, boolean) to authenticated;
commit;
