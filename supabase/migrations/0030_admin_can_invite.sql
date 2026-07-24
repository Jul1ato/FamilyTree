-- Allow admins (beheerder) to invite and manage members.
-- Previously only owners could; viewers/editors stay blocked.
-- Owners keep full control (including deleting the tree).

begin;

-- ── tree_invites ───────────────────────────────────────────────────────

drop policy if exists tree_invites_select_owner on tree_invites;
create policy tree_invites_select_owner on tree_invites for select
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

drop policy if exists tree_invites_insert on tree_invites;
create policy tree_invites_insert on tree_invites for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
    and created_by = (select auth.uid())
  );

drop policy if exists tree_invites_delete on tree_invites;
create policy tree_invites_delete on tree_invites for delete
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

-- ── memberships write ──────────────────────────────────────────────────

drop policy if exists memberships_insert on memberships;
create policy memberships_insert on memberships for insert
  with check (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
    -- Nobody may insert an owner row via this path (owners come from
    -- tree creation). Admins/owners invite viewer/editor/admin only.
    and memberships.role in ('viewer', 'editor', 'admin')
  );

drop policy if exists memberships_update on memberships;
create policy memberships_update on memberships for update
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
    -- Never rewrite the owner row through the members UI.
    and memberships.role <> 'owner'
  )
  with check (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
    and memberships.role in ('viewer', 'editor', 'admin')
  );

drop policy if exists memberships_delete on memberships;
create policy memberships_delete on memberships for delete
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
    and memberships.role <> 'owner'
  );

-- ── list_tree_members RPC ──────────────────────────────────────────────

create or replace function list_tree_members(p_tree_id uuid)
returns table(
  user_id      uuid,
  email        text,
  display_name text,
  role         tree_role,
  added_at     timestamptz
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
      and m.role in ('owner', 'admin')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
    select
      m.user_id,
      u.email::text,
      p.display_name,
      m.role,
      m.added_at
    from memberships m
    join auth.users u on u.id = m.user_id
    left join profiles p on p.id = m.user_id
    where m.tree_id = p_tree_id
    order by m.added_at;
end;
$$;

-- ── membership audit visibility ────────────────────────────────────────

drop policy if exists membership_audit_select on membership_audit;
create policy membership_audit_select on membership_audit for select
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

drop policy if exists membership_audit_insert on membership_audit;
create policy membership_audit_insert on membership_audit for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

commit;
