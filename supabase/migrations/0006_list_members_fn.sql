-- SECURITY DEFINER function so owners can list all members of their tree
-- with email addresses, without exposing auth.users directly via RLS.
--
-- Every column reference is qualified with a table alias. The OUT
-- parameters declared in RETURNS TABLE (user_id, role, ...) are in scope
-- as plpgsql variables throughout the function body, so an unqualified
-- reference to e.g. `user_id` collides with the OUT parameter and raises
-- 42702 "column reference is ambiguous". Qualifying via `m.user_id`
-- disambiguates.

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
