-- Record scans + per-tree AI settings.
--
-- Two features land on this schema:
--
--   A. Upload a photo of a historical record (a Dutch birth/marriage/
--      death akte, a church register page) and let the model transcribe
--      the people, dates and places out of it.
--   B. Ask the model to go looking for records about someone in external
--      genealogy APIs.
--
-- Both end at the same place: a review plan the user approves, applied
-- through the app's ordinary write paths. Nothing here gives the model a
-- way to write; `extraction` is a proposal parked on a row so a review
-- can be resumed tomorrow, and it is never read back as authority for
-- anything — the applier re-derives every write from what the user
-- ticked.
--
-- Design notes
-- ────────────
-- * Table + bucket template is 0048_person_photos.sql. The difference is
--   that a scan belongs to a TREE, not to a person: at upload time
--   nobody knows yet who is on the page. So the storage path is pinned
--   one segment shallower ({tree_id}/…) and there is no
--   medical_person_visible() conjunct to carry.
--
-- * RLS is written per command, never `for all`. A `for all` policy's
--   USING clause also applies to SELECT, so a single write policy would
--   silently become the read policy too (0042's lesson, restated in
--   0047 and 0058).
--
-- * The bucket is PRIVATE and gets no public-read policy. Scans are
--   photographs of documents about a family, often naming living people
--   in the margins; they are served through /api/record-scans, which
--   signs a short-lived URL only after checking membership against the
--   row.
--
-- * A scan that has been cited is evidence, and the delete policy says
--   so: once `source_id` is set, nobody can remove the row. Deleting the
--   citation's own subject would leave a `sources` row pointing at
--   nothing, which is the sort of quiet data loss this project does not
--   do.
--
-- Purely additive. Apply before deploying the code.

begin;

-- ─── record_scans ──────────────────────────────────────────────────────

create table record_scans (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,
  -- Nullable: a member who later deletes their account should not take
  -- the family's scans with them.
  uploaded_by  uuid references auth.users(id) on delete set null,

  -- Bucket-relative: {tree_id}/scan-{ts}-{rand}.{ext}
  storage_path text not null,
  mime_type    text not null check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp')
  ),

  -- The last extraction produced for this scan, as the ReviewPlan the
  -- panel renders. Null until the model has run. Kept so closing the tab
  -- mid-review doesn't cost another Opus call — NOT as a record of truth.
  extraction   jsonb,

  -- Set when the review is applied and a citation is written. From that
  -- moment the row is undeletable (see the delete policy).
  source_id    uuid references sources(id) on delete set null,
  applied_at   timestamptz,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- The row may only ever name an object inside its own tree's folder.
  -- Without this an editor of tree A could insert a row pointing at an
  -- object under tree B and use the serving proxy — which trusts the
  -- row — as a cross-tree read oracle.
  constraint record_scans_path_scoped check (
    storage_path like tree_id::text || '/%'
  ),
  constraint record_scans_path_len check (char_length(storage_path) <= 300)
);

-- One row per object: makes the row the single authority on who may see
-- a given file, which is what /api/record-scans leans on.
create unique index record_scans_path_uniq on record_scans (storage_path);

create index record_scans_tree_idx on record_scans (tree_id, created_at desc);

alter table record_scans enable row level security;

create policy record_scans_select on record_scans for select
  using (is_tree_member(tree_id));

-- uploaded_by must be the caller. The column is what the UI shows as
-- "uploaded by", and a row that lies about it is a row that blames
-- somebody else for a scan they never touched.
create policy record_scans_insert on record_scans for insert
  with check (can_write_tree(tree_id) and uploaded_by = (select auth.uid()));

create policy record_scans_update on record_scans for update
  using (can_write_tree(tree_id))
  with check (can_write_tree(tree_id));

-- A cited scan is evidence. Data preservation beats tidiness.
create policy record_scans_delete on record_scans for delete
  using (can_write_tree(tree_id) and source_id is null);

create trigger record_scans_updated_at
  before update on record_scans
  for each row execute function set_updated_at();

revoke all on record_scans from anon;
grant select, insert, update, delete on record_scans to authenticated;

-- ─── Storage: the record-scans bucket ──────────────────────────────────
--
-- public = false, and deliberately no "anyone can read" policy. Reads go
-- through /api/record-scans, which authorizes against the row and then
-- signs a one-hour URL with the service role.
--
-- 5 MB matches person-photos. The uploader shrinks to 2400px on the long
-- edge before sending, which keeps a phone photo of an A4 register page
-- well under both this and Vercel's 4.5 MB request-body ceiling.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'record-scans',
  'record-scans',
  false,
  5242880,  -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Path structure: {tree_id}/scan-*
--   (storage.foldername(name))[1] → tree_id
--
-- Only one segment to check, and it is checked against memberships
-- directly rather than through is_tree_member(): the storage policies in
-- 00085/0029/0048 all do it this way, and a mistyped uuid in the path
-- would make a helper cast raise instead of simply matching nothing.

drop policy if exists "record_scans_member_read"   on storage.objects;
drop policy if exists "record_scans_editor_insert" on storage.objects;
drop policy if exists "record_scans_editor_update" on storage.objects;
drop policy if exists "record_scans_editor_delete" on storage.objects;

create policy "record_scans_member_read"
  on storage.objects for select
  using (
    bucket_id = 'record-scans'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
    )
  );

create policy "record_scans_editor_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'record-scans'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

create policy "record_scans_editor_update"
  on storage.objects for update
  using (
    bucket_id = 'record-scans'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

-- A SELECT policy has to exist for a caller-RLS storage.remove() to match
-- anything at all (0049:286-292), and the read policy above provides it.
create policy "record_scans_editor_delete"
  on storage.objects for delete
  using (
    bucket_id = 'record-scans'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
  );

-- ─── sources.url ───────────────────────────────────────────────────────
--
-- Where the record can be read again: an Open Archives permalink, a
-- WikiTree profile, a scan the family holds. Empty for everything that
-- came out of the .hzb importer, which had no such field.
--
-- The interactive path leaves the integer `source_id` NULL. That column
-- carries the Haza-Data source number and is unique per tree — but
-- Postgres treats NULLs as distinct in a unique constraint, so any number
-- of interactive sources coexist with the imported ones without a
-- conflict.

alter table sources
  add column if not exists url text not null default ''
    check (char_length(url) <= 2048);

-- ─── tree_ai_settings ──────────────────────────────────────────────────
--
-- What a tree has decided about the AI's reach. One row per tree; an
-- absent row means the defaults below, which are the cautious ones.
--
-- apply_mode is the app's analogue of Claude Code's permission modes:
--
--   'confirm_each' — ask about every single change     (manual approve)
--   'review'       — show the whole plan, apply once   (plan mode)
--   'auto'         — apply the unambiguous part itself (bypass)
--
-- It is a DEFAULT AND A CEILING, not an instruction: a reviewer may
-- always drop to a more cautious mode for their own session, and 'auto'
-- only ever appears as an option when this row permits it.
--
-- Write is owner/admin (can_manage_privacy, 0017) because switching a
-- tree to 'auto' is a decision made on everyone else's behalf. Read is
-- any member — the review panel needs to know its ceiling before it
-- knows whether the reader may change it.

create table if not exists tree_ai_settings (
  tree_id uuid primary key references trees(id) on delete cascade,

  apply_mode text not null default 'review'
    check (apply_mode in ('review', 'confirm_each', 'auto')),

  -- Which external record providers this tree is willing to query. A
  -- provider absent from the array is not offered and its tool is never
  -- given to the model. Empty is a real, valid answer: "search nothing
  -- outside this tree".
  enabled_providers text[] not null default '{openarch,wikitree}'::text[]
    check (cardinality(enabled_providers) <= 8),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger tree_ai_settings_updated_at
  before update on tree_ai_settings
  for each row execute function set_updated_at();

alter table tree_ai_settings enable row level security;

create policy tree_ai_settings_select on tree_ai_settings
  for select using (is_tree_member(tree_id));

create policy tree_ai_settings_insert on tree_ai_settings
  for insert with check (can_manage_privacy(tree_id));

create policy tree_ai_settings_update on tree_ai_settings
  for update using (can_manage_privacy(tree_id))
  with check (can_manage_privacy(tree_id));

-- No delete policy, for the reason 0058 gives: an absent row means the
-- defaults, so "reset" is an update. A member who could delete the row
-- would be silently re-enabling providers the tree had switched off.

revoke all on tree_ai_settings from anon;
grant select, insert, update on tree_ai_settings to authenticated;

commit;
