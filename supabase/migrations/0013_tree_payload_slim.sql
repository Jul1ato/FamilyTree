-- Slim variant of the tree-payload RPC — drops fields only needed by
-- the person-drawer edit view, so cold load no longer ships them for
-- every one of the ~13k persons. The drawer lazily fetches the missing
-- fields via get_person_details when a person is focused.
--
-- Dropped fields:
--   * notes             — free-text, can be paragraphs
--   * birth_date_raw    — raw Haza encoding, only relevant to edit form
--   * death_date_raw    — same
--
-- Kept fields match what PersonCard + layout actually read on the canvas.

create or replace function get_tree_payload_slim(p_tree_id uuid)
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
            birth_date, death_date,
            alive, is_placeholder, avatar_path, updated_at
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

-- Per-person details for the slim-payload lazy-load path. Returns the
-- fields that were omitted from get_tree_payload_slim. RLS on persons
-- (is_tree_member(tree_id)) gates access — a non-member sees null.
create or replace function get_person_details(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select json_build_object(
    'id', id,
    'notes', notes,
    'birthDateRaw', birth_date_raw,
    'deathDateRaw', death_date_raw
  )
  from persons
  where id = p_person_id;
$$;
