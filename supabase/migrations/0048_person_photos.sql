-- Per-person photo gallery — multiple images per person, with caption,
-- a free-text "when was this taken", and a manual order.
--
-- Today a person has exactly one image: persons.avatar_path, a single
-- file in the `person-avatars` bucket. That is the face on the node,
-- not a photo album. This adds the album: a row per photo, its own
-- private bucket, and the same hidden-person boundary the medical data
-- got in 0042.
--
-- Design notes
-- ────────────
-- * Table template is 0038_medical_conditions.sql — composite FK so a
--   photo can never be attached to a person from another tree, plus the
--   per-person fetch RPC the drawer section calls.
--
-- * RLS is written per-command from the start (0042's lesson): a `for
--   all` policy's USING clause also applies to SELECT, and permissive
--   policies OR-combine, so `for all (can_write_tree(...))` would hand
--   every editor a read path around the hidden-person conjunct.
--
-- * The bucket is PRIVATE. 00085 created `person-avatars` public with
--   an unconditional public-read policy, and the app has been papering
--   over that with a signed-URL proxy ever since. Photos of hidden
--   persons must not be one guessed URL away, so this bucket gets no
--   public read policy at all and is served exclusively through
--   /api/photos, which signs a short-lived URL after checking that the
--   caller can see the person.
--
-- * storage_path is pinned by a CHECK to this row's own
--   {tree_id}/{person_id}/ folder. Without it, an editor could insert a
--   row pointing at another tree's object and use the proxy — which
--   trusts the row — as a cross-tree read oracle.
--
-- * Nothing here touches existing data. avatar_path stays exactly as it
--   is; the avatar and the gallery are independent.

begin;

-- ─── person_photos table ───────────────────────────────────────────────

create table person_photos (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,
  person_id    uuid not null,
  foreign key (person_id, tree_id)
    references persons(id, tree_id) on delete cascade,

  -- Bucket-relative: {tree_id}/{person_id}/photo-{ts}-{rand}.{ext}
  storage_path text not null,
  mime_type    text not null check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp')
  ),

  caption      text not null default '' check (char_length(caption) <= 500),
  -- Free text, not a date: genealogy photo dates are "summer 1952",
  -- "before the war", "1930s". Forcing ISO here would lose information.
  date_taken   text not null default '' check (char_length(date_taken) <= 100),

  sort_order   int  not null default 0,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- The row may only ever name an object inside its own folder.
  constraint person_photos_path_scoped check (
    storage_path like tree_id::text || '/' || person_id::text || '/%'
  ),
  constraint person_photos_path_len check (char_length(storage_path) <= 300)
);

-- One row per object: makes the row the single authority on who may see
-- a given file, which is what /api/photos leans on.
create unique index person_photos_path_uniq on person_photos (storage_path);

create index person_photos_tree_person_idx
  on person_photos (tree_id, person_id, sort_order);

-- ─── RLS ───────────────────────────────────────────────────────────────
--
-- medical_person_visible() (0042) is the generic "can the caller see
-- this person at all" predicate — membership plus the hidden flag. The
-- name is historical; it carries nothing medical-specific, so it is
-- reused here rather than cloned under a second name that would then
-- have to be kept in sync.
--
-- Every command states the person boundary itself rather than leaning
-- on the select policy: an unfiltered `DELETE /rest/v1/person_photos`
-- reads nothing, so the select policy never fires, and without the
-- conjunct on delete an editor could destroy the photos of a person
-- they are not allowed to know exists.

alter table person_photos enable row level security;

create policy person_photos_select on person_photos for select
  using (
    is_tree_member(tree_id)
    and medical_person_visible(person_id)
  );

create policy person_photos_insert on person_photos for insert
  with check (
    can_write_tree(tree_id)
    and medical_person_visible(person_id)
  );

-- USING carries the person conjunct too, not just WITH CHECK. With it
-- only on WITH CHECK, an unfiltered `PATCH /rest/v1/person_photos?
-- person_id=eq.<hidden>` selects the invisible rows, then fails the
-- check — so it 42501s when that person has photos and 204s when they
-- don't. Nothing is written and no bytes leak, but the status code is a
-- clean yes/no oracle for "this hidden person has a gallery". With the
-- conjunct in USING the rows aren't selected and both cases 204.
create policy person_photos_update on person_photos for update
  using (
    can_write_tree(tree_id)
    and medical_person_visible(person_id)
  )
  with check (
    can_write_tree(tree_id)
    and medical_person_visible(person_id)
  );

create policy person_photos_delete on person_photos for delete
  using (
    can_write_tree(tree_id)
    and medical_person_visible(person_id)
  );

create trigger person_photos_updated_at
  before update on person_photos
  for each row execute function set_updated_at();

-- ─── Per-person fetch RPC for the drawer's Photos section ──────────────
--
-- Security invoker — the caller's RLS gates access, so a non-member or
-- a caller who can't see a hidden person gets an empty array rather
-- than an error.
--
-- Order is (sort_order, created_at, id): sort_order is user-controlled
-- and not unique, and the tiebreakers make the order total so the grid
-- doesn't reshuffle between fetches.

create or replace function get_person_photos(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    json_agg(
      json_build_object(
        'id',          ph.id,
        'storagePath', ph.storage_path,
        'mimeType',    ph.mime_type,
        'caption',     nullif(ph.caption, ''),
        'dateTaken',   nullif(ph.date_taken, ''),
        'sortOrder',   ph.sort_order,
        'createdAt',   ph.created_at,
        'updatedAt',   ph.updated_at
      )
      order by ph.sort_order asc, ph.created_at asc, ph.id asc
    ),
    '[]'::json
  )
  from person_photos ph
  where ph.person_id = p_person_id;
$$;

-- ─── Reordering ────────────────────────────────────────────────────────
--
-- One statement, so a gallery can never be left half-renumbered. The
-- obvious client-side implementation — a loop of single-row UPDATEs
-- through PostgREST — has no transaction around it, so a failure or a
-- dropped connection midway persists an order that is neither the old
-- one nor the requested one.
--
-- Security invoker: person_photos_update gates who may do this, and a
-- caller who may not simply updates zero rows. The returned count is
-- what lets the server action tell "not allowed" apart from "done".
--
-- Ids that don't belong to this person (or this tree) match nothing
-- rather than raising: the join is the filter.

create or replace function reorder_person_photos(
  p_tree_id   uuid,
  p_person_id uuid,
  p_ids       uuid[]
)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count int;
begin
  -- ordinality is 1-based; sort_order is 0-based, matching the array
  -- index the client renumbers with optimistically. Off by one here and
  -- the grid silently renumbers itself on the next refetch.
  update person_photos ph
     set sort_order = (o.ord - 1)::int
    from unnest(p_ids) with ordinality as o(id, ord)
   where ph.id = o.id
     and ph.tree_id = p_tree_id
     and ph.person_id = p_person_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on function reorder_person_photos(uuid, uuid, uuid[]) to authenticated;

-- ─── Storage: the person-photos bucket ─────────────────────────────────
--
-- public = false, and deliberately no "anyone can read" policy. Reads
-- happen either through the /api/photos proxy (service-role signed URL,
-- after an app-side visibility check) or through the policy below for
-- direct member access.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'person-photos',
  'person-photos',
  false,
  5242880,  -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Path structure: {tree_id}/{person_id}/photo-*
--   (storage.foldername(name))[1] → tree_id
--   (storage.foldername(name))[2] → person_id
-- Same extraction 00085/0029 use for avatars, one segment deeper so the
-- hidden-person boundary reaches the objects too.
--
-- The two segments must be checked as a PAIR. Membership on segment 1
-- and visibility of segment 2 are each true on their own for someone who
-- is an editor of tree A and an ordinary member of tree B: they could
-- then write A/{person-in-B}/x.jpg. No row can ever reference that
-- object (the composite FK forbids it) and no one can reach it through
-- the app, so it would be a permanent, unreachable, billable orphan that
-- any member could keep creating. person_photo_folder_pair() closes it.

create or replace function person_photo_folder_pair(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from persons p
    where p.id = (storage.foldername(p_name))[2]::uuid
      and p.tree_id = (storage.foldername(p_name))[1]::uuid
  );
$$;

-- Grants left at the default, for the reason 0042 spells out: revoking
-- from anon turns every logged-out request that touches these policies
-- into a 500 naming this function, because the ACL check happens before
-- the AND can short-circuit. It is harmless to anon on its own — it says
-- only whether a person id sits under a tree id, and both are already
-- required to be known.

drop policy if exists "person_photos_member_read"   on storage.objects;
drop policy if exists "person_photos_editor_insert" on storage.objects;
drop policy if exists "person_photos_editor_update" on storage.objects;
drop policy if exists "person_photos_editor_delete" on storage.objects;

create policy "person_photos_member_read"
  on storage.objects for select
  using (
    bucket_id = 'person-photos'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
    )
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

create policy "person_photos_editor_insert"
  on storage.objects for insert
  with check (
    bucket_id = 'person-photos'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

create policy "person_photos_editor_update"
  on storage.objects for update
  using (
    bucket_id = 'person-photos'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

create policy "person_photos_editor_delete"
  on storage.objects for delete
  using (
    bucket_id = 'person-photos'
    and exists (
      select 1 from memberships
      where tree_id = (storage.foldername(name))[1]::uuid
        and user_id = auth.uid()
        and role in ('owner', 'admin', 'editor')
    )
    and person_photo_folder_pair(name)
    and medical_person_visible((storage.foldername(name))[2]::uuid)
  );

-- ─── Trash: photos must survive a person delete ────────────────────────
--
-- person_photos cascades when the person goes, and deletePerson is a
-- SOFT delete — it snapshots the person and their relations into
-- deletion_audit precisely so Trash can put them back. Without a photo
-- snapshot, a restored person returns with an empty gallery while every
-- one of their photos still sits in the bucket: bytes that are billed,
-- unreachable (the proxy 404s with no row to authorize against), and
-- impossible to reconnect. Deleting genealogical data as a side effect
-- of a reversible action is exactly what Trash exists to prevent.
--
-- The objects themselves are deliberately never touched by a soft
-- delete. A restore re-inserts these rows against the same storage
-- paths and the gallery comes back intact.

alter table deletion_audit
  add column if not exists photos_snapshot jsonb not null default '[]'::jsonb;

-- ─── change_log integration (0047) ─────────────────────────────────────
--
-- Adding, captioning or removing a photo is an edit like any other and
-- belongs in the history feed.
--
-- This deliberately does NOT re-declare log_genealogy_change(). Copying
-- that function's body here to bolt on one more branch would mean every
-- future edit to 0047 has to be mirrored into this file, and a missed
-- mirror silently reverts it — the failure mode is invisible, because
-- both migrations still apply cleanly. person_photos has exactly two
-- loggable columns, so a dedicated trigger is both smaller than the
-- branch would have been and immune to that whole class of mistake.
--
-- storage_path, mime_type and sort_order are never logged: a bucket path
-- is not readable history, and "moved photo 3 above photo 2" is noise.
-- A reorder therefore produces no feed entry at all.

alter table change_log drop constraint if exists change_log_entity_type_check;
alter table change_log add constraint change_log_entity_type_check check (
  entity_type in ('person','relation','life_event','medical_condition','tree','photo')
);

create or replace function log_person_photo_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_row     record;
  v_action  text;
  v_changes jsonb := '{}'::jsonb;
  v_person  persons%rowtype;
begin
  -- Service-role writes (seeding, backfills) have no uid, and are
  -- skipped for the same reason 0047 skips them.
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

  -- Cascade suppression, same footprint test 0047 uses: if the parent is
  -- already gone we are being dragged along by its delete, and deleting a
  -- person must produce one log row, not one per photo. The tree check
  -- also protects the FK — logging into a tree that is mid-delete would
  -- abort the delete.
  if tg_op = 'DELETE' then
    if not exists (select 1 from trees t where t.id = v_row.tree_id) then
      return null;
    end if;
    if not exists (select 1 from persons p where p.id = v_row.person_id) then
      return null;
    end if;
  end if;

  select * into v_person from persons p where p.id = v_row.person_id;

  if tg_op = 'UPDATE' then
    if new.caption is distinct from old.caption then
      v_changes := v_changes || jsonb_build_object(
        'caption',
        jsonb_build_object(
          'o', change_log_clip(to_jsonb(old.caption)),
          'n', change_log_clip(to_jsonb(new.caption))
        )
      );
    end if;
    if new.date_taken is distinct from old.date_taken then
      v_changes := v_changes || jsonb_build_object(
        'date_taken',
        jsonb_build_object(
          'o', change_log_clip(to_jsonb(old.date_taken)),
          'n', change_log_clip(to_jsonb(new.date_taken))
        )
      );
    end if;
    -- A reorder, or any other bookkeeping-only write, lands here with an
    -- empty diff and must not reach the feed.
    if v_changes = '{}'::jsonb then
      return null;
    end if;

  elsif tg_op = 'INSERT' then
    -- Skip empty defaults: "added a photo" shouldn't list two blanks.
    if new.caption <> '' then
      v_changes := v_changes || jsonb_build_object(
        'caption', jsonb_build_object('n', change_log_clip(to_jsonb(new.caption)))
      );
    end if;
    if new.date_taken <> '' then
      v_changes := v_changes || jsonb_build_object(
        'date_taken', jsonb_build_object('n', change_log_clip(to_jsonb(new.date_taken)))
      );
    end if;
  end if;

  insert into change_log (
    tree_id, actor_id, actor_name,
    entity_type, entity_id,
    person_id, person_name, person_hidden,
    action, changes
  )
  values (
    v_row.tree_id,
    v_actor,
    (select nullif(pr.display_name, '') from profiles pr where pr.id = v_actor),
    'photo',
    v_row.id,
    v_row.person_id,
    v_person.name,
    coalesce(v_person.hidden, false),
    v_action,
    case
      when v_action = 'delete' then null     -- the sentence says it all
      when v_changes = '{}'::jsonb then null
      else v_changes
    end
  );

  return null;
end;
$$;


drop trigger if exists person_photos_change_log on person_photos;
create trigger person_photos_change_log
  after insert or update or delete on person_photos
  for each row execute function log_person_photo_change();

commit;
