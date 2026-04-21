-- SECURITY DEFINER function so owners can list all members of their tree
-- with email addresses, without exposing auth.users directly via RLS.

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
    select 1 from memberships
    where tree_id = p_tree_id
      and user_id = (select auth.uid())
      and role = 'owner'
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
