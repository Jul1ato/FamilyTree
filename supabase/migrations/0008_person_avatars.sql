-- Add profile picture support to persons.
-- Photos are stored in the `person-avatars` Supabase Storage bucket.
-- avatar_path is the bucket-relative path: {tree_id}/{person_id}/avatar.{ext}

alter table persons add column if not exists avatar_path text;

-- Public bucket — reads are open to anyone, writes are gated by RLS below.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'person-avatars',
  'person-avatars',
  true,
  5242880,  -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Anyone can read avatars (they're public profile pictures).
create policy "person_avatars_public_read"
  on storage.objects for select
  using (bucket_id = 'person-avatars');

-- Only tree editors/owners may upload.
-- Path structure: {tree_id}/{person_id}/avatar.*
-- (storage.foldername(name))[1] extracts the first path segment → tree_id.
create policy "person_avatars_editor_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'person-avatars'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'editor')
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
        and role in ('owner', 'editor')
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
        and role in ('owner', 'editor')
    )
  );

-- Re-create get_tree_payload to include avatar_path.
create or replace function get_tree_payload(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select json_build_object(
    'persons',
    coalesce(
      (
        select json_agg(row_to_json(p))
        from (
          select
            id, name, gender, nickname,
            first_name, middle_name, surname,
            birth_date, birth_date_raw,
            death_date, death_date_raw,
            alive, notes, is_placeholder, avatar_path, updated_at
          from persons
          where tree_id = p_tree_id
          order by source_id asc nulls last
        ) p
      ),
      '[]'::json
    ),
    'relations',
    coalesce(
      (
        select json_agg(json_build_array(person1_id, person2_id, kind::text))
        from relations
        where tree_id = p_tree_id
          and kind in ('partner', 'parent_child', 'lives_with')
      ),
      '[]'::json
    )
  );
$$;
