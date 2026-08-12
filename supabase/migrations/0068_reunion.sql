-- Weerzien / Reunion — talking with someone who has died, and the
-- colorized photo that opens the scene.
--
-- Two independent things land here because they ship as one feature:
--
--  1. Four settings columns on tree_ai_settings. No new table: the row
--     already exists per tree, already has the right RLS (select =
--     is_tree_member, insert/update = can_manage_privacy), and a second
--     settings table would need all of that duplicated and kept in sync.
--
--  2. person_photos.color_path — a pointer to the colorized derivative
--     of an existing photo.
--
-- Why a COLUMN and not a second person_photos row: get_person_photos is
-- unfiltered, so a derivative row would surface as a duplicate tile in
-- every gallery, and the insert would write a "added a photo" line into
-- the change feed for something nobody added. A column is invisible to
-- both. It also keeps the original row — and therefore the original
-- object — the single authority on who may see this image, which is what
-- /api/photos leans on.
--
-- Data preservation: the derivative is strictly ADDITIVE. The original
-- object is never rewritten, never replaced, never deleted to make room.
-- Deleting a colorization is always safe and always reversible by
-- running it again; deleting the original never happens here at all.

begin;

-- ─── Reunion settings ──────────────────────────────────────────────────
--
-- Defaults follow the same rule the rest of this table follows: the free
-- thing is on, and everything that spends money at an outside provider
-- is off (or set to its local option) until an owner turns it on
-- deliberately.
--
--   reunion_enabled  true    — same cost class as the Ask-AI chat, which
--                              is already on by default. The per-user
--                              daily limiter is the money guard, not this.
--   reunion_voice    browser — the browser's own speech synthesis: free,
--                              local, nothing leaves the device.
--   reunion_face     portrait— the CSS/canvas living portrait: free,
--                              local, no photo leaves our infrastructure.
--   colorize_enabled false   — sends a photo to Replicate. Opt-in.

alter table tree_ai_settings
  add column if not exists reunion_enabled  boolean not null default true,
  add column if not exists reunion_voice    text    not null default 'browser',
  add column if not exists reunion_face     text    not null default 'portrait',
  add column if not exists colorize_enabled boolean not null default false;

-- Named CHECKs added separately: `add column ... check (...)` generates a
-- system name, which makes this migration impossible to write idempotently
-- and impossible to alter later without looking the name up by hand.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tree_ai_settings_reunion_voice_check'
  ) then
    alter table tree_ai_settings
      add constraint tree_ai_settings_reunion_voice_check
      check (reunion_voice in ('off', 'browser', 'elevenlabs'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'tree_ai_settings_reunion_face_check'
  ) then
    alter table tree_ai_settings
      add constraint tree_ai_settings_reunion_face_check
      check (reunion_face in ('portrait', 'stream'));
  end if;
end
$$;

-- ─── The colorized derivative ──────────────────────────────────────────
--
-- Same folder discipline as storage_path (0048): the row may only ever
-- name an object inside its own {tree_id}/{person_id}/ folder. Without
-- it, an editor could point color_path at another tree's object and use
-- the serving proxy — which trusts the row — as a cross-tree read oracle.
--
-- 320 rather than 300: the derivative's name is the original's plus a
-- deterministic ".color.{ext}" suffix, and an original sitting at exactly
-- the 300-character limit would otherwise have no legal derivative name.

alter table person_photos add column if not exists color_path text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'person_photos_color_path_scoped'
  ) then
    alter table person_photos
      add constraint person_photos_color_path_scoped check (
        color_path is null
        or (
          color_path like tree_id::text || '/' || person_id::text || '/%'
          and char_length(color_path) <= 320
        )
      );
  end if;
end
$$;

-- One row per derivative object, for exactly the reason 0048 makes
-- storage_path unique: the row is what authorizes the object, so two rows
-- claiming one object would mean two different answers to "who may see
-- this". Partial, because NULL is the overwhelmingly common case.
create unique index if not exists person_photos_color_path_uniq
  on person_photos (color_path) where color_path is not null;

-- No change_log work needed. log_person_photo_change (0048) builds its
-- UPDATE diff from caption and date_taken only, and returns early when
-- the diff is empty — so writing color_path produces no feed entry, which
-- is what we want: nobody "edited" the photo, the app derived something
-- alongside it.

-- ─── get_person_photos, plus colorPath ─────────────────────────────────
--
-- Byte-for-byte the 0048 definition with one added key. Same security
-- invoker, same ordering, same grants posture — replaced rather than
-- altered because a SQL function body cannot be patched in place.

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
        'colorPath',   nullif(ph.color_path, ''),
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

commit;
