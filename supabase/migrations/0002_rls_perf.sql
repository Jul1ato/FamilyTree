-- RLS performance patch.
-- Problem: the original policies used `is_tree_member(tree_id)` /
-- `can_write_tree(tree_id)` — SECURITY DEFINER SQL functions that the
-- planner treats as opaque, so they're re-evaluated per row. On a 13k
-- persons scan under Supabase Cloud's 8s statement timeout, that's
-- enough to kill the query.
--
-- Fix: inline the membership check as a scalar subquery. Wrapping
-- `auth.uid()` in `(select auth.uid())` converts it to an InitPlan the
-- planner evaluates once per query, not once per row.

begin;

-- Drop and recreate the data-table policies with the inlined form.
drop policy if exists places_select      on places;
drop policy if exists places_write       on places;
drop policy if exists persons_select     on persons;
drop policy if exists persons_write      on persons;
drop policy if exists relations_select   on relations;
drop policy if exists relations_write    on relations;
drop policy if exists occupations_select on occupations;
drop policy if exists occupations_write  on occupations;
drop policy if exists sources_select     on sources;
drop policy if exists sources_write      on sources;
drop policy if exists import_jobs_select on import_jobs;
drop policy if exists import_jobs_write  on import_jobs;

-- Read: tree_id in (the user's memberships). Evaluated once per query.
create policy places_select on places for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy places_write on places for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

create policy persons_select on persons for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy persons_write on persons for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

create policy relations_select on relations for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy relations_write on relations for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

create policy occupations_select on occupations for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy occupations_write on occupations for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

create policy sources_select on sources for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy sources_write on sources for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

create policy import_jobs_select on import_jobs for select
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy import_jobs_write on import_jobs for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','editor')));

-- Same treatment for trees and memberships.
drop policy if exists trees_select on trees;
drop policy if exists trees_update on trees;
drop policy if exists trees_delete on trees;
create policy trees_select on trees for select
  using (id in (select tree_id from memberships where user_id = (select auth.uid())));
create policy trees_update on trees for update
  using (id in (select tree_id from memberships where user_id = (select auth.uid()) and role = 'owner'))
  with check (id in (select tree_id from memberships where user_id = (select auth.uid()) and role = 'owner'));
create policy trees_delete on trees for delete
  using (id in (select tree_id from memberships where user_id = (select auth.uid()) and role = 'owner'));

drop policy if exists memberships_select on memberships;
drop policy if exists memberships_write on memberships;
create policy memberships_select on memberships for select
  using (tree_id in (select tree_id from memberships m where m.user_id = (select auth.uid())));
create policy memberships_write on memberships for all
  using (tree_id in (select tree_id from memberships m where m.user_id = (select auth.uid()) and m.role = 'owner'))
  with check (tree_id in (select tree_id from memberships m where m.user_id = (select auth.uid()) and m.role = 'owner'));

-- person_sources: route through persons.tree_id.
drop policy if exists person_sources_select on person_sources;
drop policy if exists person_sources_write on person_sources;
create policy person_sources_select on person_sources for select
  using (
    exists (
      select 1 from persons p
      where p.id = person_id
        and p.tree_id in (select tree_id from memberships where user_id = (select auth.uid()))
    )
  );
create policy person_sources_write on person_sources for all
  using (
    exists (
      select 1 from persons p
      where p.id = person_id
        and p.tree_id in (
          select tree_id from memberships
          where user_id = (select auth.uid()) and role in ('owner','editor')
        )
    )
  )
  with check (
    exists (
      select 1 from persons p
      where p.id = person_id
        and p.tree_id in (
          select tree_id from memberships
          where user_id = (select auth.uid()) and role in ('owner','editor')
        )
    )
  );

commit;
