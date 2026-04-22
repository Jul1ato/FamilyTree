-- Fix list_tree_members for deployments that already applied the
-- original (broken) 0006 migration. The NOT EXISTS block referenced
-- `user_id` and `role` unqualified, which collided with the OUT
-- parameters of the same names declared in RETURNS TABLE and raised
-- 42702 "column reference is ambiguous" on every call. The members
-- page then silently rendered "no members yet" because listMembers
-- swallowed the error.
--
-- Safe to run against any 0006-applied database: CREATE OR REPLACE
-- FUNCTION updates the body in place without touching permissions.

create or replace function list_tree_members(p_tree_id uuid)
returns table(
  user_id   uuid,
  email     text,
  role      tree_role,
  added_at  timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from memberships m
    where m.tree_id = p_tree_id
      and m.user_id = (select auth.uid())
      and m.role = 'owner'
  ) then
    raise exception 'not owner' using errcode = '42501';
  end if;

  return query
    select
      m.user_id,
      u.email::text,
      m.role,
      m.added_at
    from memberships m
    join auth.users u on u.id = m.user_id
    where m.tree_id = p_tree_id
    order by m.added_at;
end;
$$;
