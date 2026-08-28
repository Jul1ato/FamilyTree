-- A photo for a member, to go with the name 0075 made readable.
--
-- Mirrors the person-avatars stack (00085 / 00095) with one deliberate
-- difference: this bucket is PRIVATE. person-avatars was created public
-- and later fronted by the /api/avatars proxy precisely because a public
-- bucket hands out permanent unguessable-but-shareable URLs to anyone
-- who ever sees one. There is no reason to repeat that here — a member's
-- own face is read through /api/member-avatars, which checks on every
-- request that the caller actually shares a tree with them.
--
-- Path convention: {userId}/avatar-{timestamp}.{ext}. The first segment
-- is the owner, which is the whole of the write authorization: you may
-- write into your own folder and nobody else's. The timestamp is the
-- same trick 00085 uses — a stable filename leaves the browser and CDN
-- serving the previous image after a replace, and changing format leaves
-- the old object orphaned.

begin;

alter table profiles
  add column if not exists avatar_path text
  constraint profiles_avatar_path_shape check (
    avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,64}$'
  );

comment on column profiles.avatar_path is
  'Bucket-relative path in member-avatars: {userId}/avatar-{ts}.{ext}. Read through /api/member-avatars, never as a public storage URL.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'member-avatars',
  'member-avatars',
  false,
  5242880,  -- 5 MB, same ceiling as person avatars
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Writes: your own folder only. auth.uid() is the first path segment, so
-- there is no way to phrase "upload a picture as someone else".
drop policy if exists member_avatars_own_insert on storage.objects;
create policy member_avatars_own_insert
  on storage.objects for insert
  with check (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists member_avatars_own_update on storage.objects;
create policy member_avatars_own_update
  on storage.objects for update
  using (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists member_avatars_own_delete on storage.objects;
create policy member_avatars_own_delete
  on storage.objects for delete
  using (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Reads: your own file, directly. Everyone else's goes through the
-- proxy on a service-role client, which is where "do we actually share
-- a tree" is decided — a policy here cannot express that cheaply, and a
-- private bucket means no path leaks a readable URL anyway.
drop policy if exists member_avatars_own_read on storage.objects;
create policy member_avatars_own_read
  on storage.objects for select
  using (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ─── The roster RPC grows a column ──────────────────────────────────
--
-- DROP then CREATE, not CREATE OR REPLACE: Postgres refuses to replace a
-- function whose RETURNS TABLE shape changes ("cannot change return type
-- of existing function"), and the near-miss version of this — adding a
-- defaulted argument instead — silently creates a second overload and
-- every call then fails with 42725 "function is not unique". 0073 has
-- the scar tissue on that one.
drop function if exists list_tree_member_profiles(uuid);

create function list_tree_member_profiles(p_tree_id uuid)
returns table (
  user_id      uuid,
  display_name text,
  avatar_path  text,
  role         tree_role,
  added_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  return query
  select m.user_id, p.display_name, p.avatar_path, m.role, m.added_at
  from memberships m
  left join profiles p on p.id = m.user_id
  where m.tree_id = p_tree_id
  order by m.added_at;
end;
$$;

comment on function list_tree_member_profiles(uuid) is
  'Roster for any member of the tree: name, avatar, role, joined date. Never email — that stays owner/admin-only via list_tree_members (0030).';

revoke all on function list_tree_member_profiles(uuid) from public, anon;
grant execute on function list_tree_member_profiles(uuid) to authenticated;

commit;
