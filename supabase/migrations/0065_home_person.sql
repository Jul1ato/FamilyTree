-- The /start onboarding wizard picks a "home person" — the root of the
-- pedigree the user just built. Without somewhere to record that choice,
-- a from-scratch tree keeps falling back to the child-count heuristic
-- below, which can crown a grandparent with a big family over the
-- person the user actually opened the tree to look at.
--
-- home_person_id is nullable and `on delete set null`: unset (imported
-- trees, trees whose wizard was skipped) or a deleted home person both
-- fall through cleanly to the existing two branches, unchanged.

begin;

alter table trees
  add column home_person_id uuid references persons(id) on delete set null;

comment on column trees.home_person_id is
  'Root person chosen by the /start wizard. Preferred by get_default_focus_person over the child-count heuristic; nullable and falls back cleanly when unset or deleted.';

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
      select t.home_person_id
      from trees t
      join persons p on p.id = t.home_person_id
      where t.id = p_tree_id
        and p.tree_id = p_tree_id
        and p.is_placeholder = false
    ),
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

commit;
