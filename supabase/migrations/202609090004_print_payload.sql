-- Printing needs names, dates and connectors, not avatars or place records.
-- Materialize visible people once: the old payload checked each relation's
-- endpoints with separate RLS-protected person lookups and joined four places.
create or replace function public.get_tree_print_payload(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with visible as materialized (
    select id, name, gender, birth_date, death_date, source_id
    from persons
    where tree_id = p_tree_id and not hidden
  )
  select json_build_object(
    'persons', coalesce((
      select json_agg(json_build_object(
        'id', id, 'name', name, 'gender', gender,
        'birth_date', birth_date, 'death_date', death_date
      ) order by source_id asc nulls last) from visible
    ), '[]'::json),
    'relations', coalesce((
      select json_agg(json_build_array(
        r.person1_id, r.person2_id, r.kind::text,
        case when r.kind = 'partner' then r.marriage_date else null end,
        null,
        case when r.kind = 'partner' and r.is_ended then coalesce(r.end_date, '') else null end,
        null,
        case when r.kind = 'partner' then r.relationship_type::text else null end
      ))
      from relations r
      join visible p1 on p1.id = r.person1_id
      join visible p2 on p2.id = r.person2_id
      where r.tree_id = p_tree_id
        and r.kind in ('partner', 'parent_child', 'lives_with')
    ), '[]'::json)
  );
$$;

revoke all on function public.get_tree_print_payload(uuid) from public, anon;
grant execute on function public.get_tree_print_payload(uuid) to authenticated, service_role;
