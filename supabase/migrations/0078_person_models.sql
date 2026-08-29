-- 0078: Weerzien Phase E (viewing tier) — one 3D head artifact per person.
--
-- The spike (docs/plans/reunion-3d-spike.md) passed all four gates on
-- 2026-08-29, family likeness included. What ships now is the VIEWING
-- tier only: a `person_models` row points at a LAM avatar ZIP (gaussian
-- splats + FLAME rig, ~4 MB) in a new private `person-models` bucket,
-- served through /api/models the same way person-photos are served.
-- Generation stays the Modal recipe in docs/plans/reunion-3d-spike-assets
-- (no hosted LAM exists anywhere as of 2026-08-29), so rows are inserted
-- by script today; the status column already speaks the async-pipeline
-- vocabulary so a future in-app generator needs no schema change.
--
-- Every access rule is a deliberate mirror of person_photos (0048): the
-- row is the single authority on who may see the artifact, the path CHECK
-- pins the object to the row's own folder, and the person-visibility
-- conjunct rides along everywhere the tree-membership check does.

-- ─── Table ─────────────────────────────────────────────────────────────

create table if not exists person_models (
  id               uuid primary key default gen_random_uuid(),
  tree_id          uuid not null references trees(id) on delete cascade,
  person_id        uuid not null,
  status           text not null default 'ready' check (
    status in ('queued', 'processing', 'ready', 'failed')
  ),
  storage_path     text not null,
  preview_path     text,
  source_photo_ids uuid[] not null default '{}',
  prediction_id    text,
  error            text,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- Same composite FK discipline as person_photos: the person must belong
  -- to the tree the row claims, and deleting the person removes the row.
  foreign key (person_id, tree_id)
    references persons(id, tree_id) on delete cascade,

  -- One model per person per tree; regeneration replaces, never stacks.
  constraint person_models_person_uniq unique (tree_id, person_id),

  constraint person_models_path_scoped check (
    storage_path like tree_id::text || '/' || person_id::text || '/%'
  ),
  constraint person_models_path_len check (char_length(storage_path) <= 300),
  constraint person_models_preview_scoped check (
    preview_path is null
    or (
      preview_path like tree_id::text || '/' || person_id::text || '/%'
      and char_length(preview_path) <= 320
    )
  )
);

-- The proxy resolves objects by exact path; the row is its authority.
create unique index if not exists person_models_path_uniq
  on person_models (storage_path);

create trigger person_models_updated_at
  before update on person_models
  for each row execute function set_updated_at();

-- ─── Row-level security ────────────────────────────────────────────────
--
-- Reads for every member who may see the person; writes for the privacy
-- tier (owner/admin) — a 3D likeness of the dead is a privacy decision,
-- not routine editing, so this is can_manage_privacy rather than
-- person_photos' can_write_tree.

alter table person_models enable row level security;

create policy person_models_select on person_models for select
  using (
    is_tree_member(tree_id)
    and medical_person_visible(person_id)
  );

create policy person_models_insert on person_models for insert
  with check (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

create policy person_models_update on person_models for update
  using (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  )
  with check (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

create policy person_models_delete on person_models for delete
  using (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

-- ─── Bucket ────────────────────────────────────────────────────────────
--
-- The person-photos bucket's 5 MB cap and image-mime allowlist exclude
-- model artifacts, hence a bucket of their own. 100 MB headroom (today's
-- artifacts are ~4 MB; the gate ceiling was 50 MB).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'person-models',
  'person-models',
  false,
  104857600,  -- 100 MB
  array['application/zip', 'application/octet-stream', 'image/png']
)
on conflict (id) do nothing;

-- Folder pair checked as a PAIR (0048's lesson): segment 1 must be a tree
-- the caller can act in AND segment 2 a person of that same tree, or an
-- admin of tree A could park objects under tree B's folder.
create or replace function person_model_folder_pair(p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from persons
    where id = (storage.foldername(p_name))[2]::uuid
      and tree_id = (storage.foldername(p_name))[1]::uuid
  );
$$;

drop policy if exists "person_models_member_read" on storage.objects;
create policy "person_models_member_read"
  on storage.objects for select
  using (
    bucket_id = 'person-models'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
    )
    and person_model_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

drop policy if exists "person_models_admin_insert" on storage.objects;
create policy "person_models_admin_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'person-models'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin')
    )
    and person_model_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

drop policy if exists "person_models_admin_update" on storage.objects;
create policy "person_models_admin_update"
  on storage.objects for update
  using (
    bucket_id = 'person-models'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin')
    )
    and person_model_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

drop policy if exists "person_models_admin_delete" on storage.objects;
create policy "person_models_admin_delete"
  on storage.objects for delete
  using (
    bucket_id = 'person-models'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin')
    )
    and person_model_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

-- ─── Delete safety ─────────────────────────────────────────────────────
--
-- Person soft-delete snapshots model rows exactly as it snapshots photo
-- rows, so the trash purge can remove the bytes (the row itself cascades
-- away with the person; bytes never cascade).

alter table deletion_audit
  add column if not exists models_snapshot jsonb not null default '[]'::jsonb;

-- ─── The face ladder gains its rung ────────────────────────────────────

alter table tree_ai_settings
  drop constraint if exists tree_ai_settings_reunion_face_check;
alter table tree_ai_settings
  add constraint tree_ai_settings_reunion_face_check
  check (reunion_face in ('portrait', 'stream', 'model3d'));
