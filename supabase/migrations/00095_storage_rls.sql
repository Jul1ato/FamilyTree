-- Storage RLS for person-avatars bucket (already in use via uploadPersonAvatar).
-- Persons table has avatar_path stored as "{treeId}/{personId}/avatar.{ext}".
-- Only tree members (any role) can read; only owner/editor can write/delete.
--
-- NOTE: This migration creates policies on storage.objects.
-- The bucket "person-avatars" must already exist in the Supabase dashboard.
-- If it does not exist yet, create it there and then run this migration.

begin;

-- Read: any member of the tree can view avatars
create policy "avatar_read" on storage.objects
  for select
  using (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid())
    )
  );

-- Write: only owner or editor can upload/overwrite
create policy "avatar_insert" on storage.objects
  for insert
  with check (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'editor')
    )
  );

create policy "avatar_update" on storage.objects
  for update
  using (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'editor')
    )
  );

create policy "avatar_delete" on storage.objects
  for delete
  using (
    bucket_id = 'person-avatars'
    and (storage.foldername(name))[1] in (
      select tree_id::text
      from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'editor')
    )
  );

commit;
