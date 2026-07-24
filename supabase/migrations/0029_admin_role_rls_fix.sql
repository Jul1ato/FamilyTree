-- Admin was added to tree_role in 0016 and to can_write_tree() in 0017,
-- but the hot-path RLS policies from 0002 (and storage/avatar/trash
-- policies) still hardcoded role in ('owner','editor'). An invitee
-- joining as admin could view the tree but not edit — include admin.
--
-- Also: accept_tree_invite used ON CONFLICT DO NOTHING, so an existing
-- member who accepted a higher-role invite kept their old role. Upsert
-- the invite role instead.

begin;

-- ── Table write policies: include admin ────────────────────────────────

drop policy if exists places_write on places;
create policy places_write on places for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists persons_write on persons;
create policy persons_write on persons for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists relations_write on relations;
create policy relations_write on relations for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists occupations_write on occupations;
create policy occupations_write on occupations for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists sources_write on sources;
create policy sources_write on sources for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists import_jobs_write on import_jobs;
create policy import_jobs_write on import_jobs for all
  using (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')))
  with check (tree_id in (select tree_id from memberships where user_id = (select auth.uid()) and role in ('owner','admin','editor')));

drop policy if exists person_sources_write on person_sources;
create policy person_sources_write on person_sources for all
  using (
    exists (
      select 1 from persons p
      where p.id = person_id
        and p.tree_id in (
          select tree_id from memberships
          where user_id = (select auth.uid()) and role in ('owner','admin','editor')
        )
    )
  )
  with check (
    exists (
      select 1 from persons p
      where p.id = person_id
        and p.tree_id in (
          select tree_id from memberships
          where user_id = (select auth.uid()) and role in ('owner','admin','editor')
        )
    )
  );

-- ── Deletion audit (trash): writers include admin; readers stay any member ─

drop policy if exists deletion_audit_insert on deletion_audit;
drop policy if exists deletion_audit_update on deletion_audit;

create policy deletion_audit_insert on deletion_audit for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','admin','editor')
    )
  );

create policy deletion_audit_update on deletion_audit for update
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','admin','editor')
    )
  )
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','admin','editor')
    )
  );

-- ── Storage: person-avatars (policies from 0008 + 0009) ────────────────

drop policy if exists "person_avatars_editor_insert" on storage.objects;
drop policy if exists "person_avatars_editor_update" on storage.objects;
drop policy if exists "person_avatars_editor_delete" on storage.objects;

create policy "person_avatars_editor_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'person-avatars'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

create policy "person_avatars_editor_update"
  on storage.objects for update
  using (
    bucket_id = 'person-avatars'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

create policy "person_avatars_editor_delete"
  on storage.objects for delete
  using (
    bucket_id = 'person-avatars'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

drop policy if exists "avatar_insert" on storage.objects;
drop policy if exists "avatar_update" on storage.objects;
drop policy if exists "avatar_delete" on storage.objects;

create policy "avatar_insert" on storage.objects
  for insert
  with check (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin', 'editor')
    )
  );

create policy "avatar_update" on storage.objects
  for update
  using (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin', 'editor')
    )
  );

create policy "avatar_delete" on storage.objects
  for delete
  using (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin', 'editor')
    )
  );

-- ── Accept invite: apply invite role even if already a member ──────────

create or replace function accept_tree_invite(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite tree_invites%rowtype;
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_invite from tree_invites where tree_invites.code = accept_tree_invite.code;
  if not found then
    raise exception 'invite not found' using errcode = 'P0001';
  end if;
  if v_invite.accepted_at is not null then
    if v_invite.accepted_by = v_user then
      return v_invite.tree_id;
    end if;
    raise exception 'invite already used' using errcode = 'P0002';
  end if;
  if v_invite.expires_at < now() then
    raise exception 'invite expired' using errcode = 'P0003';
  end if;

  -- Owners are assigned at tree creation only — never via invite.
  if v_invite.role = 'owner' then
    raise exception 'invite not found' using errcode = 'P0001';
  end if;

  insert into memberships (tree_id, user_id, role)
  values (v_invite.tree_id, v_user, v_invite.role)
  on conflict (tree_id, user_id) do update
    set role = excluded.role;

  update tree_invites
     set accepted_by = v_user, accepted_at = now()
   where id = v_invite.id;

  return v_invite.tree_id;
end;
$$;

commit;
