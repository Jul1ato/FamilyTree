-- Replace ~35 parallel PostgREST page-queries with a single server-side
-- aggregate. Both functions use security invoker so the caller's RLS
-- policies (from 0002_rls_perf) apply — a non-member gets empty arrays.

-- Full tree payload: all persons + qualifying relations in one JSON object.
create or replace function get_tree_payload(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select json_build_object(
    'persons',
    coalesce(
      (
        select json_agg(row_to_json(p))
        from (
          select
            id, name, gender, nickname,
            first_name, middle_name, surname,
            birth_date, birth_date_raw,
            death_date, death_date_raw,
            alive, notes, is_placeholder, updated_at
          from persons
          where tree_id = p_tree_id
          order by source_id asc nulls last
        ) p
      ),
      '[]'::json
    ),
    'relations',
    coalesce(
      (
        select json_agg(json_build_array(person1_id, person2_id, kind::text))
        from relations
        where tree_id = p_tree_id
          and kind in ('partner', 'parent_child', 'lives_with')
      ),
      '[]'::json
    )
  );
$$;

-- Best initial focus person: highest child count, non-placeholder.
-- Replaces the sequential while-loop in defaultFocusPersonId().
create or replace function get_default_focus_person(p_tree_id uuid)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  with child_counts as (
    select person2_id as person_id, count(*) as n
    from relations
    where tree_id = p_tree_id and kind = 'parent_child'
    group by person2_id
  )
  select coalesce(
    (
      select cc.person_id
      from child_counts cc
      join persons p on p.id = cc.person_id
      where p.tree_id = p_tree_id and p.is_placeholder = false
      order by cc.n desc
      limit 1
    ),
    (
      select id
      from persons
      where tree_id = p_tree_id and is_placeholder = false
      order by source_id asc nulls last
      limit 1
    )
  );
$$;
