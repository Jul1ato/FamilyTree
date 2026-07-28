-- Allow non-owner members to leave a tree (delete their own membership).
-- Owners cannot leave via this policy — ownership transfer is separate.

begin;

alter type membership_event add value if not exists 'member_left';

drop policy if exists memberships_delete on memberships;
create policy memberships_delete on memberships for delete
  using (
    -- Self-leave (not owner)
    (
      user_id = (select auth.uid())
      and role <> 'owner'
    )
    or
    -- Owner/admin remove another non-owner member
    (
      exists (
        select 1 from memberships m
        where m.tree_id = memberships.tree_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin')
      )
      and memberships.role <> 'owner'
    )
  );

-- Members need to write their own leave audit row before the membership
-- disappears; allow any current member to insert audit for their tree.
drop policy if exists membership_audit_insert on membership_audit;
create policy membership_audit_insert on membership_audit for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid())
    )
  );

commit;
