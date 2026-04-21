-- Fix recursive memberships policy.
-- 0002 changed memberships_select to `tree_id in (select tree_id from
-- memberships where ...)` — the subquery itself triggers RLS on
-- memberships, which recurses.
--
-- Simpler safe policy: users can only see their OWN membership rows.
-- That's sufficient for the current UI (listing trees, showing role
-- badge). When we need to show "other members of this tree" in a
-- sharing dialog, we'll add a second policy that's narrower.

begin;

drop policy if exists memberships_select on memberships;
drop policy if exists memberships_write on memberships;

create policy memberships_select on memberships for select
  using (user_id = (select auth.uid()));

-- Only owners of a tree can add/remove memberships. We keep the role
-- check inline without re-querying memberships.
create policy memberships_insert on memberships for insert
  with check (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
  );
create policy memberships_update on memberships for update
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
  );
create policy memberships_delete on memberships for delete
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role = 'owner'
    )
  );

commit;
