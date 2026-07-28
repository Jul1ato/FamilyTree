-- Only the tree owner may remove or rewrite other members' roles.
-- Invited admins keep invite + self-leave; they must not manage
-- people the owner (or other admins) brought into the tree.

begin;

drop policy if exists memberships_update on memberships;
create policy memberships_update on memberships for update
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
    and memberships.role <> 'owner'
    and memberships.user_id <> (
      select owner_id from trees where id = memberships.tree_id
    )
  )
  with check (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
    and memberships.role in ('viewer', 'editor', 'admin')
    and memberships.user_id <> (
      select owner_id from trees where id = memberships.tree_id
    )
  );

drop policy if exists memberships_delete on memberships;
create policy memberships_delete on memberships for delete
  using (
    (
      -- Self-leave (non-owners only)
      user_id = (select auth.uid())
      and role <> 'owner'
      and user_id <> (
        select owner_id from trees where id = memberships.tree_id
      )
    )
    or (
      -- Tree owner removes another non-owner member
      exists (
        select 1 from memberships m
        where m.tree_id = memberships.tree_id
          and m.user_id = (select auth.uid())
          and m.role = 'owner'
      )
      and memberships.role <> 'owner'
      and memberships.user_id <> (
        select owner_id from trees where id = memberships.tree_id
      )
    )
  );

commit;
