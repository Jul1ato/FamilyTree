-- Server-side cycle check for parent_child edges — replaces the
-- paginated client-side BFS in addRelation that was making ~22
-- sequential round-trips on 13k-person trees (~1s silent wait per
-- add-parent / add-child click).
--
-- Semantics: returns true if adding the edge (p_child_id → p_parent_id,
-- meaning "child has this parent") would create a parent-child cycle.
-- A cycle exists if p_parent_id is already a descendant of p_child_id,
-- i.e. reachable by walking parent_child edges downward from p_child_id.
--
-- The recursive CTE uses UNION (not UNION ALL) so each descendant is
-- visited at most once — even if the existing data already contains a
-- cycle, recursion terminates instead of looping forever.
--
-- security invoker: the caller's RLS gates access to relations. A
-- non-member sees zero rows and always gets `false` here; the
-- subsequent insert in addRelation will fail with 42501 instead, which
-- is the right error class.

create or replace function would_create_parent_child_cycle(
  p_tree_id uuid,
  p_child_id uuid,
  p_parent_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  with recursive descendants(id) as (
    select p_child_id
    union
    select r.person1_id
    from relations r
    join descendants d on r.person2_id = d.id
    where r.tree_id = p_tree_id and r.kind = 'parent_child'
  )
  select exists (select 1 from descendants where id = p_parent_id);
$$;
