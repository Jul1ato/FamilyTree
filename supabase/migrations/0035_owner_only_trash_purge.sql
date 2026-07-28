-- Only the tree owner may permanently purge trash entries
-- (delete from deletion_audit). Editors/admins can still soft-delete
-- into trash and restore; emptying / permanent delete is owner-only.

begin;

drop policy if exists deletion_audit_delete on deletion_audit;
create policy deletion_audit_delete on deletion_audit for delete
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = deletion_audit.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
    or deletion_audit.tree_id in (
      select id from trees where owner_id = (select auth.uid())
    )
  );

commit;
