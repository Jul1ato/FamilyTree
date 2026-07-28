-- Heal demoted tree owners and harden membership policies so
-- trees.owner_id can never be removed/rewritten via members UI.
--
-- Background: migration 0029's accept_tree_invite used
--   on conflict do update set role = excluded.role
-- which could overwrite role='owner' if the owner somehow accepted an
-- invite for their own tree. 0031 already blocks that path; this heals
-- existing rows and locks the owner_id user down in RLS.

begin;

-- Restore membership.role for anyone who is trees.owner_id.
update memberships m
set role = 'owner'
from trees t
where m.tree_id = t.id
  and m.user_id = t.owner_id
  and m.role is distinct from 'owner';

-- Ensure an owner membership row exists when missing.
insert into memberships (tree_id, user_id, role)
select t.id, t.owner_id, 'owner'
from trees t
where not exists (
  select 1 from memberships m
  where m.tree_id = t.id and m.user_id = t.owner_id
)
on conflict (tree_id, user_id) do update set role = 'owner';

drop policy if exists memberships_update on memberships;
create policy memberships_update on memberships for update
  using (
    exists (
      select 1 from memberships m
      where m.tree_id = memberships.tree_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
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
        and m.role in ('owner', 'admin')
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
      -- Managers removing someone else
      exists (
        select 1 from memberships m
        where m.tree_id = memberships.tree_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin')
      )
      and memberships.role <> 'owner'
      and memberships.user_id <> (
        select owner_id from trees where id = memberships.tree_id
      )
    )
    or (
      -- Self-leave (non-owners only) — see 0032
      user_id = (select auth.uid())
      and role <> 'owner'
      and user_id <> (
        select owner_id from trees where id = memberships.tree_id
      )
    )
  );

commit;
