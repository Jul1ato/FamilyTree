-- Medical documents — file attachments hanging off a single medical
-- condition (the ADHD diagnosis PDF under the ADHD row, not a loose pile
-- of files on the person).
--
-- This is the most sensitive data in the app, so it deliberately goes
-- further than 0048_person_photos.sql on every axis:
--
--   * Owner/admin only. Editors and viewers must never learn that a
--     document EXISTS, so every policy uses can_manage_privacy() where
--     photos use can_write_tree(), and the storage policies below do NOT
--     copy 0048's `role in ('owner','admin','editor')` clause.
--
--   * The bucket holds ciphertext only. The app encrypts with AES-256-GCM
--     before upload (apps/web/lib/crypto/medical-docs.ts) and decrypts on
--     the way out through /api/medical-docs/[docId]. There are no signed
--     URLs anywhere: a leaked bucket listing yields opaque blobs, and a
--     leaked database dump yields rows without a key. allowed_mime_types
--     is octet-stream because that is genuinely all the bucket ever sees.
--
--   * storage_path is pinned by CHECK + unique index to this row's own
--     {tree_id}/{person_id}/ folder, and that constraint is load-bearing
--     rather than tidy: the download proxy trusts the row, so an owner of
--     tree A who could point a row at tree B's object would have a
--     cross-tree decrypt oracle. AAD does not save you there — the row's
--     own path IS the AAD.
--
--   * Deleting a condition that still has documents is REFUSED by a
--     trigger, not just by the server action. Data preservation is
--     absolute here; bytes only ever disappear via an explicit
--     owner-only, fresh-2FA purge.
--
-- Nothing here modifies or removes existing data.

begin;

-- ─── Composite FK target on medical_conditions ─────────────────────────
--
-- Same trick 0038:31 used for persons. medical_documents names a
-- condition, a person and a tree; a single composite FK proves all three
-- agree, so no crafted write can hang a document off a condition that
-- belongs to another person or another tree. `id` is already the PK, so
-- this adds no new uniqueness in practice — only an FK target.

-- Wrapped rather than written as a bare ALTER, and the same goes for the
-- `if not exists` clauses throughout this file: migrations here are
-- applied with `supabase db query --linked -f` followed by a manual
-- `migration repair`, so a run that fails halfway cannot simply be
-- retried. Everything below is safe to re-run.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'medical_conditions_id_tree_person_unique'
  ) then
    alter table medical_conditions
      add constraint medical_conditions_id_tree_person_unique
      unique (id, tree_id, person_id);
  end if;
end
$$;

-- ─── medical_documents table ───────────────────────────────────────────

create table if not exists medical_documents (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,
  person_id    uuid not null,
  condition_id uuid not null,
  foreign key (condition_id, tree_id, person_id)
    references medical_conditions (id, tree_id, person_id) on delete cascade,

  -- Bucket-relative: {tree_id}/{person_id}/doc-{ts}-{rand}.bin
  storage_path text not null,

  -- The ORIGINAL file name, shown in the UI and sent back in
  -- Content-Disposition. Never used to build the storage key.
  file_name    text not null check (
    char_length(file_name) between 1 and 200
    and file_name !~ '[/\\]'
  ),
  title        text not null default '' check (char_length(title) <= 200),

  -- The plaintext's type. The bucket only ever sees octet-stream; this is
  -- what the proxy serves it back as, and the allowlist is repeated
  -- server-side in the route so a rewritten row still cannot make the
  -- CSP-exempt download path serve text/html.
  mime_type    text not null check (
    mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),

  -- Plaintext size. Capped at 4 MB, not 10: Vercel's serverless request
  -- body limit is 4.5 MB and cannot be raised from next.config, so a
  -- larger cap would pass every local test and 413 only in production.
  size_bytes   int not null check (size_bytes > 0 and size_bytes <= 4194304),

  -- Which key sealed this blob. Rotation = add a v2 key, re-encrypt, bump
  -- this. Without the column a rotation would have to be a flag day.
  key_version  smallint not null default 1 check (key_version >= 1),

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  constraint medical_documents_path_scoped check (
    storage_path like tree_id::text || '/' || person_id::text || '/%'
  ),
  constraint medical_documents_path_len check (char_length(storage_path) <= 300)
);

-- One row per object: the row is the single authority on who may decrypt
-- a given blob, which is exactly what /api/medical-docs leans on.
create unique index if not exists medical_documents_path_uniq on medical_documents (storage_path);

create index if not exists medical_documents_person_idx
  on medical_documents (tree_id, person_id, condition_id, created_at);

-- ─── RLS ───────────────────────────────────────────────────────────────
--
-- Per-command from the start (0042's lesson: a `for all` policy's USING
-- clause also applies to SELECT, and permissive policies OR-combine).
--
-- Both conjuncts on all four commands, and on UPDATE in USING as well as
-- WITH CHECK — 0048:106-121 spells out why: with the person conjunct only
-- in WITH CHECK, an unfiltered PATCH turns the status code into a clean
-- yes/no oracle for "this person has documents".
--
-- can_manage_privacy(), not can_write_tree(): an editor must not be able
-- to read, write, or count these rows.

alter table medical_documents enable row level security;

drop policy if exists medical_documents_select on medical_documents;
create policy medical_documents_select on medical_documents for select
  using (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

drop policy if exists medical_documents_insert on medical_documents;
create policy medical_documents_insert on medical_documents for insert
  with check (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

drop policy if exists medical_documents_update on medical_documents;
create policy medical_documents_update on medical_documents for update
  using (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  )
  with check (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

drop policy if exists medical_documents_delete on medical_documents;
create policy medical_documents_delete on medical_documents for delete
  using (
    can_manage_privacy(tree_id)
    and medical_person_visible(person_id)
  );

drop trigger if exists medical_documents_updated_at on medical_documents;
create trigger medical_documents_updated_at
  before update on medical_documents
  for each row execute function set_updated_at();

-- ─── Deleting a condition with documents is refused ────────────────────
--
-- The composite FK cascades, so without this a single
-- `DELETE /rest/v1/medical_conditions?id=eq.<id>` would silently destroy
-- every attached document row and strand its encrypted bytes in the
-- bucket forever. The server action checks too, but the action is not the
-- only door — PostgREST is exposed.
--
-- The guard has to let LEGITIMATE cascades through. Same footprint test
-- 0047:264-276 uses, because pg_trigger_depth() does not work (an AFTER
-- trigger fired by ON DELETE CASCADE reports depth 1, exactly like a
-- direct statement — verified on PG 16):
--
--   * person delete → the persons row is already gone when the RI
--     cascade fires this trigger.
--   * tree delete → trees is a DIRECT parent of medical_conditions, and
--     that RI trigger can fire before the persons one (trigger-name
--     ordering), so the persons row may still exist. The trees check is
--     order-independent: the trees row always dies first.
--
-- Accepted leak: a refused delete tells an EDITOR that the condition has
-- attachments — one bit they are otherwise not entitled to — and they
-- cannot clear it themselves, since they cannot see or delete the
-- documents. Both are deliberate. Never destroying data an owner has to
-- explicitly release outranks a one-bit existence hint, and the UI shows
-- a neutral "ask an admin" message rather than naming files.

create or replace function refuse_medical_condition_delete_with_documents()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from trees t where t.id = old.tree_id) then
    return old;
  end if;
  if not exists (select 1 from persons p where p.id = old.person_id) then
    return old;
  end if;

  if exists (select 1 from medical_documents d where d.condition_id = old.id) then
    raise exception 'condition_has_documents'
      using errcode = 'P0001';
  end if;

  return old;
end;
$$;

drop trigger if exists medical_conditions_refuse_delete on medical_conditions;
create trigger medical_conditions_refuse_delete
  before delete on medical_conditions
  for each row execute function refuse_medical_condition_delete_with_documents();

-- ─── Per-person fetch RPC for the drawer's Medical section ─────────────
--
-- Security invoker — the caller's RLS gates access, so an editor asking
-- for a person's documents gets [] rather than an error, and cannot tell
-- "none" apart from "not allowed".
--
-- storage_path is deliberately NOT returned. The client never needs it
-- (downloads go through /api/medical-docs/{id}), and a path in a JSON
-- payload is one screenshot away from being a support ticket attachment.
--
-- Explicit grant: get_person_photos (0048) has none, which works only
-- because functions default to EXECUTE for PUBLIC. Stating it here means
-- a future default-revoke doesn't quietly break the section.

create or replace function get_person_medical_documents(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'id',          d.id,
        'conditionId', d.condition_id,
        'fileName',    d.file_name,
        'title',       nullif(d.title, ''),
        'mimeType',    d.mime_type,
        'sizeBytes',   d.size_bytes,
        'createdAt',   d.created_at,
        'updatedAt',   d.updated_at
      )
      order by d.created_at asc, d.id asc
    ),
    '[]'::json
  )
  from medical_documents d
  where d.person_id = p_person_id;
$$;

grant execute on function get_person_medical_documents(uuid) to authenticated;

-- ─── Storage: the medical-docs bucket ──────────────────────────────────
--
-- private, and only ever holds AES-256-GCM ciphertext (iv ‖ ct ‖ tag), so
-- octet-stream is the honest MIME allowlist. The size limit is the 4 MB
-- plaintext cap plus a kilobyte of headroom for the 28 bytes of GCM
-- framing.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'medical-docs',
  'medical-docs',
  false,
  4195328,  -- 4 MiB + 1 KiB
  array['application/octet-stream']
)
on conflict (id) do nothing;

-- SELECT, INSERT and DELETE. No UPDATE policy on purpose: an object is
-- never mutated in place — a replacement is a new row at a new path.
--
-- The SELECT policy is not a convenience. Postgres applies SELECT
-- policies to the rows a DELETE reads through its WHERE clause, so with
-- an insert+delete pair alone `storage.remove()` matched zero rows and
-- returned success, leaving every deleted document's ciphertext in the
-- bucket forever — unreferenced, unbillable to any person, and
-- impossible to find again. (Measured on PG 16 against a replay of every
-- migration; 0048 never hit this because it has a member-read policy.)
-- Reading these objects is harmless on its own: they are AES-256-GCM
-- blobs, and the key lives only in the app's environment.
--
-- person_photo_folder_pair() (0048:245-258) is reused rather than cloned:
-- despite the name it carries nothing photo-specific, it just says
-- "segment 2 is a person inside segment 1". The pair has to be checked
-- together — membership of tree A and visibility of a person in tree B
-- are each true on their own for someone who belongs to both.
--
-- Note the absence of 0048's `role in ('owner','admin','editor')`:
-- can_manage_privacy() is owner+admin, and copying the photo clause would
-- have handed editors delete power over medical bytes.

drop policy if exists "medical_docs_admin_read"   on storage.objects;
drop policy if exists "medical_docs_admin_insert" on storage.objects;
drop policy if exists "medical_docs_admin_delete" on storage.objects;

create policy "medical_docs_admin_read"
  on storage.objects for select
  using (
    bucket_id = 'medical-docs'
    and can_manage_privacy((storage.foldername(name))[1]::uuid)
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

create policy "medical_docs_admin_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'medical-docs'
    and can_manage_privacy((storage.foldername(name))[1]::uuid)
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

create policy "medical_docs_admin_delete"
  on storage.objects for delete
  using (
    bucket_id = 'medical-docs'
    and can_manage_privacy((storage.foldername(name))[1]::uuid)
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

-- ─── Orphan capture: no blob is ever nameless ──────────────────────────
--
-- deletePerson() snapshots medical rows before it deletes, but the server
-- action is not the only door. `persons_write` is FOR ALL for owner,
-- admin AND editor (0029:20-23), so an editor with the anon key and their
-- own session can issue
--
--   DELETE /rest/v1/persons?tree_id=eq.<tree>
--
-- straight from devtools — the exact threat 0042's own header describes.
-- persons cascades to medical_conditions (0038:37-38), which cascades to
-- medical_documents, and none of it goes near the app. Before this
-- trigger that left encrypted objects in the bucket with NOTHING anywhere
-- recording whose they were: unreachable, unbillable to any person, and
-- unrecoverable even by the owner. For a project where losing
-- genealogical data is never an acceptable side effect, that is the worst
-- possible failure mode.
--
-- So the row's metadata is copied out on its way down, and only when the
-- delete is a cascade — detected with the same footprint test used
-- everywhere else in this file. A deliberate single-document delete is
-- not a cascade, so it archives nothing and the app is free to remove the
-- bytes as it always did.
--
-- No FK on tree_id or person_id, deliberately: the whole point is to
-- outlive them. Same reasoning as deletion_audit.original_person_id.

create table if not exists medical_document_orphans (
  id           uuid primary key,
  tree_id      uuid not null,
  person_id    uuid not null,
  condition_id uuid not null,
  storage_path text not null,
  file_name    text not null,
  mime_type    text not null,
  size_bytes   int  not null,
  key_version  smallint not null,
  created_at   timestamptz not null,
  archived_at  timestamptz not null default now()
);

create index if not exists medical_document_orphans_tree_idx
  on medical_document_orphans (tree_id, person_id);

alter table medical_document_orphans enable row level security;

-- Readable by owner/admin while the tree still exists; after a tree
-- delete nobody can read it through the API at all and it becomes purely
-- a service-role recovery record. Writes come from the trigger below,
-- which is SECURITY DEFINER.
drop policy if exists medical_document_orphans_select on medical_document_orphans;
create policy medical_document_orphans_select on medical_document_orphans for select
  using (can_manage_privacy(tree_id));

revoke insert, update, delete on medical_document_orphans from authenticated, anon;

create or replace function capture_orphaned_medical_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only cascades. A direct delete is the app releasing a document on
  -- purpose, and it removes the object itself right afterwards.
  if exists (select 1 from trees t where t.id = old.tree_id)
     and exists (select 1 from persons p where p.id = old.person_id)
     and exists (select 1 from medical_conditions c where c.id = old.condition_id)
  then
    return old;
  end if;

  insert into medical_document_orphans (
    id, tree_id, person_id, condition_id,
    storage_path, file_name, mime_type, size_bytes, key_version, created_at
  )
  values (
    old.id, old.tree_id, old.person_id, old.condition_id,
    old.storage_path, old.file_name, old.mime_type, old.size_bytes,
    old.key_version, old.created_at
  )
  on conflict (id) do nothing;

  return old;
end;
$$;

drop trigger if exists medical_documents_capture_orphan on medical_documents;
create trigger medical_documents_capture_orphan
  before delete on medical_documents
  for each row execute function capture_orphaned_medical_document();

-- A restore re-inserts the document rows against their original ids and
-- paths, at which point the object is referenced again and the orphan
-- record is answered. Doing it here rather than in restorePerson() means
-- it also self-heals if the rows are put back by hand.
create or replace function clear_medical_document_orphan()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from medical_document_orphans where id = new.id;
  return null;
end;
$$;

drop trigger if exists medical_documents_clear_orphan on medical_documents;
create trigger medical_documents_clear_orphan
  after insert on medical_documents
  for each row execute function clear_medical_document_orphan();

-- ─── Trash: medical data must survive a person delete ──────────────────
--
-- deleting a person is a SOFT delete, but medical_conditions (and now
-- medical_documents) cascade hard. 0048 solved the same problem for
-- photos with a snapshot column on deletion_audit — that cannot be
-- repeated here, because deletion_audit's select policy is ANY MEMBER
-- (0004:40-45): a conditions snapshot in that table would publish every
-- deleted person's diagnoses to every viewer in the tree.
--
-- Hence a side table with its own owner/admin-only policy. Writes are
-- service-role only (same shape as auth_events_audit, 0040:86-89): the
-- snapshot has to be taken by a client that can read medical rows, and
-- the caller deleting the person may well be an editor who cannot.

create table if not exists deletion_audit_medical (
  audit_id            uuid primary key references deletion_audit(id) on delete cascade,
  tree_id             uuid not null references trees(id) on delete cascade,
  conditions_snapshot jsonb not null,
  documents_snapshot  jsonb not null,
  created_at          timestamptz not null default now()
);

alter table deletion_audit_medical enable row level security;

drop policy if exists deletion_audit_medical_select on deletion_audit_medical;
create policy deletion_audit_medical_select on deletion_audit_medical for select
  using (can_manage_privacy(tree_id));

-- No insert/update/delete policy: the app writes these with the
-- service-role client, which bypasses RLS. Revoking the three write verbs
-- (not SELECT — that flows through the policy above) makes that explicit.
revoke insert, update, delete on deletion_audit_medical from authenticated, anon;

-- ─── Retention must not orphan encrypted bytes ─────────────────────────
--
-- 0011's nightly purge deletes deletion_audit rows outright. For photos
-- that already strands objects in the bucket (pre-existing, untouched
-- here). For medical documents it would be worse: the bytes are billed,
-- undeletable through any UI, and the only record of which person they
-- belonged to would be gone.
--
-- SQL cannot call the storage API, so the purge skips the audit rows
-- whose snapshot is the only remaining pointer to a live object. Those
-- are released exactly one way: an owner emptying the trash with fresh
-- 2FA, which deletes the objects first and the row second.
--
-- Both skips are deliberately NARROW. "Any row with a medical side row"
-- was the obvious rule and the wrong one:
--
--   * On the restored branch it would keep every restored person's
--     conditions_snapshot — condition names, categories and free-text
--     notes — forever, quietly defeating the 90-day retention it sits
--     inside. A restored person's documents are referenced by live rows
--     again, so there is nothing to protect. The exists() below keeps
--     only the case that actually matters: a restore that did NOT put
--     the document rows back, where the snapshot is again the last
--     pointer.
--
--   * On the runaway cap it would exempt the very rows most likely to
--     be produced in bulk. Only documents are irreplaceable (bytes in a
--     bucket); a conditions-only snapshot is metadata and follows the
--     same cap the person and relation snapshots already do.

create or replace function purge_old_audit_rows()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Purge rows that have been restored and are older than 90 days.
  -- (They are no longer actionable; the person is back in the tree.)
  delete from deletion_audit
  where restored_at is not null
    and restored_at < now() - interval '90 days'
    and not exists (
      select 1
      from deletion_audit_medical dam
      join lateral jsonb_array_elements(dam.documents_snapshot) as doc on true
      where dam.audit_id = deletion_audit.id
        and not exists (
          select 1 from medical_documents md
          where md.storage_path = doc ->> 'storage_path'
        )
    );

  -- Per-tree safety cap: keep only the 500 most recent unrestored rows.
  -- Normal use produces far fewer rows; this guards against runaway scripts.
  delete from deletion_audit
  where id in (
    select id
    from (
      select id,
             row_number() over (partition by tree_id order by deleted_at desc) as rn
      from deletion_audit
      where restored_at is null
    ) ranked
    where rn > 500
  )
  and not exists (
    select 1 from deletion_audit_medical dam
    where dam.audit_id = deletion_audit.id
      and jsonb_array_length(dam.documents_snapshot) > 0
  );

  -- Auth/security events: keep one year.
  delete from auth_events_audit
  where created_at < now() - interval '365 days';
end;
$$;

-- ─── change_log integration (0047) ─────────────────────────────────────
--
-- Attaching or removing a diagnosis document belongs in the history feed
-- — but only for the people allowed to know it happened.
--
-- Like 0048, this does NOT re-declare log_genealogy_change(); a dedicated
-- trigger is smaller than the branch would have been and cannot silently
-- revert a future edit to 0047.
--
-- changes is ALWAYS null and is_sensitive is always true. A file name is
-- itself medical information ("adhd-diagnosis.pdf"), so the feed records
-- that a document was added or removed and nothing more.

alter table change_log drop constraint if exists change_log_entity_type_check;
alter table change_log add constraint change_log_entity_type_check check (
  entity_type in (
    'person','relation','life_event','medical_condition','tree','photo',
    'medical_document'
  )
);

create or replace function log_medical_document_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_row    record;
  v_action text;
  v_person persons%rowtype;
begin
  -- Service-role writes (trash restore re-inserts) have no uid, and are
  -- skipped for the same reason 0047 skips them: a restore is not an edit.
  if v_actor is null then
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_row := old;
    v_action := 'delete';
  else
    v_row := new;
    v_action := lower(tg_op);
  end if;

  -- title is the only user-editable column, so an UPDATE that leaves it
  -- alone is bookkeeping (the updated_at trigger, a restore) and must not
  -- reach the feed. 0048:429-433 makes the same call for photo reorders.
  -- It matters more here: `changes` is always null on these entries, so a
  -- spurious "X edited a medical document" is indistinguishable from a
  -- real one.
  if tg_op = 'UPDATE' and new.title is not distinct from old.title then
    return null;
  end if;

  -- Cascade suppression by footprint. Three parents can drag this row
  -- along: the tree, the person, and the condition. The tree check also
  -- protects change_log's own FK — logging into a tree that is mid-delete
  -- would abort the delete (0047:274-276).
  if tg_op = 'DELETE' then
    if not exists (select 1 from trees t where t.id = v_row.tree_id) then
      return null;
    end if;
    if not exists (select 1 from persons p where p.id = v_row.person_id) then
      return null;
    end if;
    if not exists (
      select 1 from medical_conditions c where c.id = v_row.condition_id
    ) then
      return null;
    end if;
  end if;

  select * into v_person from persons p where p.id = v_row.person_id;

  insert into change_log (
    tree_id, actor_id, actor_name,
    entity_type, entity_id,
    person_id, person_name, person_hidden,
    action, changes, is_sensitive
  )
  values (
    v_row.tree_id,
    v_actor,
    (select nullif(pr.display_name, '') from profiles pr where pr.id = v_actor),
    'medical_document',
    v_row.id,
    v_row.person_id,
    v_person.name,
    coalesce(v_person.hidden, false),
    v_action,
    null,
    true
  );

  return null;
end;
$$;

drop trigger if exists medical_documents_change_log on medical_documents;
create trigger medical_documents_change_log
  after insert or update or delete on medical_documents
  for each row execute function log_medical_document_change();

-- ─── The feed must not announce that a document exists ─────────────────
--
-- list_tree_changes is member-wide. is_sensitive already strips the diff,
-- but the SENTENCE ("Julian added a medical document to Anna") is itself
-- the leak this feature is built to prevent, so medical_document rows are
-- dropped entirely for anyone who is not owner/admin.
--
-- This re-declares 0047:527-634 verbatim plus one conjunct. That mirror
-- obligation is real: any future edit to list_tree_changes has to land
-- here too, or applying migrations in order silently reverts it.

create or replace function list_tree_changes(
  p_tree_id       uuid,
  p_person_id     uuid default null,
  p_before_created timestamptz default null,
  p_before_id     uuid default null,
  p_limit         int default 50
)
returns table (
  id                  uuid,
  actor_id            uuid,
  actor_name          text,
  is_self             boolean,
  entity_type         text,
  entity_id           uuid,
  person_id           uuid,
  person_name         text,
  related_person_id   uuid,
  related_person_name text,
  entity_label        text,
  action              text,
  changes             jsonb,
  is_sensitive        boolean,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  if (p_before_created is null) <> (p_before_id is null) then
    raise exception 'pagination cursor needs both p_before_created and p_before_id'
      using errcode = '22023';
  end if;

  return query
  select
    cl.id,
    cl.actor_id,
    cl.actor_name,
    -- coalesce, not a bare comparison: actor_id is nulled when the auth
    -- account is deleted, and NULL would flow to the client as a
    -- non-boolean in a boolean-typed field.
    coalesce(cl.actor_id = (select auth.uid()), false) as is_self,
    cl.entity_type,
    cl.entity_id,
    cl.person_id,
    cl.person_name,
    cl.related_person_id,
    cl.related_person_name,
    cl.entity_label,
    cl.action,
    -- Belt and braces: is_sensitive rows are written with changes null
    -- already, but a future entity type that forgets to do so still
    -- can't leak through this function.
    case when cl.is_sensitive then null else cl.changes end,
    cl.is_sensitive,
    cl.created_at
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    and (p_person_id is null or cl.person_id = p_person_id)
    -- Medical documents are owner/admin-only, and unlike every other
    -- sensitive entry the mere existence of the row is the secret.
    and (
      cl.entity_type <> 'medical_document'
      or (select can_manage_privacy(p_tree_id))
    )
    -- A hidden person's edits are invisible to everyone who can't see
    -- the person.
    --
    -- coalesce(live, snapshot): the person's CURRENT flag decides while
    -- they exist, so un-hiding someone reveals their past edits along
    -- with the rest of their record. The write-time snapshot is the
    -- fallback for exactly one case — the person has been deleted, the
    -- join no longer matches, and a plain `p.hidden` test would fail
    -- open and dump every diff ever recorded about a hidden person into
    -- everyone's feed.
    --
    -- The second endpoint matters just as much: a relation row renders
    -- as "Anna linked Jan and <other>", so leaving related_person_id
    -- unchecked would print a hidden person's name to an editor who is
    -- not allowed to know they exist. Dropping the whole row is what
    -- get_tree_payload_slim (0017) already does with an edge that has a
    -- hidden endpoint.
    and (
      not coalesce(p.hidden, cl.person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    and (
      not coalesce(p2.hidden, cl.related_person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    -- Half a cursor is a bug in the caller, not a request to start over:
    -- honouring `before` alone would silently drop every row sharing
    -- that timestamp, and `beforeId` alone would re-serve page 1 forever.
    and (
      p_before_created is null
      or (cl.created_at, cl.id) < (p_before_created, p_before_id)
    )
  order by cl.created_at desc, cl.id desc
  limit v_limit;
end;
$$;

grant execute on function list_tree_changes(uuid, uuid, timestamptz, uuid, int)
  to authenticated;

commit;
