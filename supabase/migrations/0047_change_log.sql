-- Change history — a "git log" for the tree.
--
-- Members can already see what was DELETED (deletion_audit → Trash), but
-- nothing records who edited what. persons/relations/life_events carry
-- updated_at and no updated_by, so "Anna changed Jan's birth date
-- yesterday" is unanswerable today.
--
-- Design notes
-- ────────────
-- * Capture happens in AFTER triggers, not in the server actions. There
--   are ~18 mutation entry points in tree/[personId]/actions.ts plus the
--   PATCH route; a trigger catches all of them, plus anything added
--   later, and can't be bypassed by a direct PostgREST call.
--
-- * auth.uid() is readable inside a trigger here for the same reason
--   persons_enforce_hidden_privacy (0017) works: every end-user write
--   arrives through PostgREST with the session JWT in the request GUCs.
--   Service-role paths (the HZB importer) have no uid, and are skipped
--   on purpose — a 13k-person import must not produce 13k log rows.
--
-- * Nothing here deletes data, and there is no retention purge: this is
--   history, and history doesn't expire. The rows are small metadata; a
--   cap can be added later if a tree's log ever reaches millions.
--
-- * Privacy: hidden persons' rows are filtered at read time, flips of
--   the `hidden` flag are never logged at all, medical values never
--   enter the table, and free-text notes are recorded as a "changed"
--   marker rather than their contents.

begin;

-- ─── The log table ─────────────────────────────────────────────────────

create table if not exists change_log (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,

  -- Actor. actor_name is a write-time snapshot of profiles.display_name
  -- (git-author semantics: renaming yourself doesn't rewrite history).
  -- It also solves a real access problem — profiles is self-select-only
  -- and list_tree_members is owner/admin-gated, so a plain member has
  -- no way to resolve another member's name at read time.
  actor_id     uuid references auth.users(id) on delete set null,
  actor_name   text,

  entity_type  text not null check (
    entity_type in ('person','relation','life_event','medical_condition','tree')
  ),
  entity_id    uuid,

  -- Anchor person for the "history of this person" filter. Deliberately
  -- NOT a foreign key: the log must survive the person's deletion, just
  -- like deletion_audit.original_person_id.
  person_id           uuid,
  person_name         text,
  -- Other endpoint, for relation rows ("linked X and Y").
  related_person_id   uuid,
  related_person_name text,

  -- Visibility snapshot, taken at write time.
  --
  -- The obvious design is to join persons at read time and check
  -- persons.hidden. That fails open the moment the person is deleted:
  -- the join misses, and every diff ever recorded about a hidden person
  -- — plus the fact that they had medical rows at all — becomes
  -- readable by every member. Snapshotting means a hidden person keeps
  -- the visibility they had in life. While the person still exists the
  -- live flag wins (see list_tree_changes), so this is a fallback for
  -- deleted rows, not a second source of truth.
  person_hidden         boolean not null default false,
  related_person_hidden boolean not null default false,

  -- Human-facing sub-type: the relation kind, or the life-event kind.
  entity_label text,

  action       text not null check (
    action in ('insert','update','delete','import')
  ),

  -- {"birth_date": {"o": "1920", "n": "1921-03-02"}} — null for deletes
  -- and for anything sensitive.
  changes      jsonb,
  is_sensitive boolean not null default false,

  -- clock_timestamp(), NOT now(): now() is transaction time, so every
  -- row a multi-statement save produces would carry an identical
  -- timestamp. The keyset cursor then has nothing but a random uuid v4
  -- to break the tie with, which both scrambles the display order
  -- within one save and lets a caller who passes only `before` skip the
  -- rest of the tie group.
  created_at   timestamptz not null default clock_timestamp()
);

-- Feed order. id breaks ties so keyset pagination is total.
create index if not exists change_log_tree_idx
  on change_log (tree_id, created_at desc, id desc);

-- No partial "visible rows only" index to go with it. The read filter is
-- coalesce(persons.hidden, snapshot), which depends on a join and so
-- can't imply any predicate on change_log alone — an index on the
-- snapshot would simply never be chosen. The cost this leaves on the
-- table is a scan past a hidden person's rows before a page fills, which
-- needs tens of thousands of hand edits on one hidden person to be
-- noticeable; the import path, which is where the row counts actually
-- come from, writes nothing here at all.

-- "History of this person" filter.
create index if not exists change_log_person_idx
  on change_log (tree_id, person_id, created_at desc, id desc)
  where person_id is not null;

-- ─── Access: deny by default ──────────────────────────────────────────
--
-- RLS on with ZERO policies, plus an explicit revoke of the Supabase
-- default grants. Every read goes through list_tree_changes() below;
-- every write goes through the SECURITY DEFINER trigger. No end user
-- can read this table directly, and none can forge or rewrite an entry.
--
-- Note the revoke is not redundant with "no policies": a permissive
-- policy added by mistake in a future migration would immediately open
-- the table, and a `for all` policy would silently grant SELECT too.
-- With the grants gone, such a mistake is still inert.

alter table change_log enable row level security;
revoke all on change_log from authenticated, anon;

-- ─── Value helpers ─────────────────────────────────────────────────────

-- Long free text (event info, professions pasted from a document) would
-- otherwise bloat every row and blow out the feed layout. 200 chars is
-- comfortably past "did the value change and roughly to what".
create or replace function change_log_clip(v jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when v is null or jsonb_typeof(v) <> 'string' then v
    when char_length(v #>> '{}') <= 200 then v
    else to_jsonb(left(v #>> '{}', 200) || '…')
  end;
$$;

-- Place columns are stored as uuids; the feed needs names. Returns
-- jsonb null when the id is null or the place row isn't in this tree.
--
-- The tree_id argument is load-bearing, not defensive tidiness:
-- persons.birth_place_id references places(id) with no tree constraint,
-- so an editor of tree A can point one of their own people at a place
-- uuid belonging to tree B and read the resolved name back out of their
-- own feed. Scoping the lookup closes that oracle at the source.
create or replace function change_log_place_name(v jsonb, p_tree_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when v is null or jsonb_typeof(v) <> 'string' then null
    else (
      select to_jsonb(p.name) from places p
      where p.id = (v #>> '{}')::uuid and p.tree_id = p_tree_id
    )
  end;
$$;

-- Only the trigger calls this, and the trigger runs as the (superuser)
-- owner, so the ACL check never applies to it. Revoking keeps the
-- function from being callable as /rest/v1/rpc/change_log_place_name.
-- Unlike the RLS helpers in 0042, this one appears in no policy
-- expression, so there is no anon-500 hazard in revoking it.
revoke all on function change_log_place_name(jsonb, uuid) from public, anon, authenticated;

-- Resolve a person uuid to a name, within one tree.
--
-- Same reasoning as above: relations.person1_id/person2_id are not
-- tree-scoped either, so an unqualified lookup would write another
-- tree's person name into related_person_name.
create or replace function change_log_person_name(v jsonb, p_tree_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when v is null or jsonb_typeof(v) <> 'string' then null
    else (
      select p.name from persons p
      where p.id = (v #>> '{}')::uuid and p.tree_id = p_tree_id
    )
  end;
$$;

revoke all on function change_log_person_name(jsonb, uuid) from public, anon, authenticated;

-- ─── The capture trigger ───────────────────────────────────────────────

create or replace function log_genealogy_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor        uuid := auth.uid();
  v_row          record;
  v_old          jsonb;
  v_new          jsonb;
  v_changes      jsonb := '{}'::jsonb;
  v_key          text;
  v_label        text;
  v_ov           jsonb;
  v_nv           jsonb;
  v_entity_type  text;
  v_person_id    uuid;
  v_person_name  text;
  v_related_id   uuid;
  v_entity_label text;
  v_sensitive    boolean := false;
  v_action       text;
  v_person_hidden  boolean := false;
  v_related_hidden boolean := false;

  -- Columns that must never reach the feed.
  --   ids/bookkeeping: pure noise
  --   hidden:          leaks who is hidden, and bulkHidePersons would
  --                    flood the log with hundreds of rows per click
  --   *_raw:           (matched by suffix below) the decoded twin is
  --                    logged alongside it, and the Haza packed form
  --                    ("32922434") means nothing to a reader
  skip_cols constant text[] := array[
    'id','tree_id','source_id','created_at','updated_at','hidden'
  ];

  -- Structural columns: identity, not description. On INSERT they are
  -- redundant — the sentence already says "linked X and Y as partners".
  -- On UPDATE they are the single most consequential edit anyone can
  -- make (re-parenting a child, turning a partnership into a
  -- parent-child link, moving a medical record onto someone else), so
  -- they are reported there, with uuids resolved to names.
  structural_cols constant text[] := array[
    'kind','person_id','relation_id','person1_id','person2_id'
  ];

  -- Free text / opaque paths: record that they changed, never the value.
  marker_cols constant text[] := array['notes','avatar_path'];
begin
  -- Service-role writes (HZB import, seeding, backfills) have no uid.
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

  -- ── Cascade suppression ──
  --
  -- Deleting a person must produce ONE log row, not one per cascaded
  -- relation, event and medical row. The obvious guard —
  -- pg_trigger_depth() > 1 — does not work: an AFTER trigger fired by
  -- an ON DELETE CASCADE reports depth 1, exactly like a direct
  -- statement (verified on PG 16). So detect the cascade by its
  -- footprint instead: if the row's parent is already gone, we are
  -- being dragged along by that parent's delete.
  --
  -- The tree check is not just noise control — change_log.tree_id has
  -- an FK, so inserting a row for a tree that is mid-delete would abort
  -- the whole delete.
  if tg_op = 'DELETE'
     and not exists (select 1 from trees t where t.id = v_row.tree_id) then
    return null;
  end if;

  -- ── Entity classification + anchor person ──
  if tg_table_name = 'persons' then
    v_entity_type := 'person';
    v_person_id := v_row.id;
    -- Take the name off the row, not out of persons: on DELETE the row
    -- is already gone by the time this AFTER trigger runs, and a
    -- nameless "someone was deleted" entry is the one row in the feed
    -- that most needs a name.
    v_person_name := v_row.name;

  elsif tg_table_name = 'relations' then
    v_entity_type := 'relation';
    v_person_id := v_row.person1_id;
    v_related_id := v_row.person2_id;
    v_entity_label := v_row.kind::text;
    -- Either endpoint gone => cascade from that person's delete.
    if tg_op = 'DELETE'
       and not (exists (select 1 from persons p where p.id = v_row.person1_id)
            and exists (select 1 from persons p where p.id = v_row.person2_id)) then
      return null;
    end if;

  elsif tg_table_name = 'life_events' then
    v_entity_type := 'life_event';
    v_entity_label := v_row.kind::text;
    v_person_id := v_row.person_id;
    if tg_op = 'DELETE' and (
         (v_row.person_id is not null
            and not exists (select 1 from persons p where p.id = v_row.person_id))
      or (v_row.relation_id is not null
            and not exists (select 1 from relations r where r.id = v_row.relation_id))
    ) then
      return null;
    end if;
    -- Relation-scoped events (marriage, divorce) carry no person_id;
    -- anchor them on one of the partners so they show up in that
    -- person's history.
    if v_person_id is null and v_row.relation_id is not null then
      select r.person1_id, r.person2_id
        into v_person_id, v_related_id
        from relations r where r.id = v_row.relation_id;
    end if;

  elsif tg_table_name = 'medical_conditions' then
    v_entity_type := 'medical_condition';
    v_person_id := v_row.person_id;
    -- Category names are themselves medical information.
    v_sensitive := true;
    if tg_op = 'DELETE'
       and not exists (select 1 from persons p where p.id = v_row.person_id) then
      return null;
    end if;
  else
    return null;
  end if;

  -- ── Diff ──
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);

    for v_key in select jsonb_object_keys(v_new) loop
      continue when v_key = any(skip_cols) or v_key like '%\_raw';

      v_ov := v_old -> v_key;
      v_nv := v_new -> v_key;
      continue when v_ov is not distinct from v_nv;

      v_label := v_key;

      if v_key = any(marker_cols) then
        v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('changed', true));
        continue;
      end if;

      if v_key like '%place_id' then
        v_label := left(v_key, char_length(v_key) - 3);   -- drop "_id"
        v_ov := change_log_place_name(v_ov, v_row.tree_id);
        v_nv := change_log_place_name(v_nv, v_row.tree_id);
        -- Two different rows in `places` spelled the same way is not a
        -- change anyone can see. But if NEITHER side resolves we know
        -- nothing, and swallowing the entry would silently drop the
        -- only diff on the row — so only take the shortcut when at
        -- least one side produced a name.
        continue when v_ov is not distinct from v_nv
                  and (v_ov is not null or v_nv is not null);
      end if;

      -- Structural FKs: report them as names, not uuids.
      if v_key in ('person_id','person1_id','person2_id') then
        v_ov := to_jsonb(change_log_person_name(v_ov, v_row.tree_id));
        v_nv := to_jsonb(change_log_person_name(v_nv, v_row.tree_id));
      end if;

      -- A relation has no name to resolve to, and a bare uuid is worse
      -- than nothing in a feed. Record that the event was re-anchored.
      if v_key = 'relation_id' then
        v_changes := v_changes || jsonb_build_object(
          v_key, jsonb_build_object('changed', true)
        );
        continue;
      end if;

      v_changes := v_changes || jsonb_build_object(
        v_label,
        jsonb_build_object('o', change_log_clip(v_ov), 'n', change_log_clip(v_nv))
      );
    end loop;

    -- The drawer writes every field on every save and relies on an
    -- updated_at CAS, so a "Save" with no edits still issues an UPDATE.
    -- Those must not appear in the feed. Same for a hidden-only flip,
    -- which lands here with an empty diff by construction.
    if v_changes = '{}'::jsonb then
      return null;
    end if;

  elsif tg_op = 'INSERT' then
    v_new := to_jsonb(new);

    for v_key in select jsonb_object_keys(v_new) loop
      continue when v_key = any(skip_cols)
                 or v_key = any(structural_cols)
                 or v_key = any(marker_cols)
                 or v_key like '%\_raw';

      v_nv := v_new -> v_key;
      -- Skip defaults: an "added a person" row shouldn't list every
      -- empty string and false flag on the new record. `alive` is the
      -- exception — alive=false at creation means "deceased", which is
      -- exactly the kind of thing the feed should show.
      continue when v_nv is null
                 or jsonb_typeof(v_nv) = 'null'
                 or v_nv = '""'::jsonb
                 or (v_nv = 'false'::jsonb and v_key <> 'alive');

      v_label := v_key;
      if v_key like '%place_id' then
        v_label := left(v_key, char_length(v_key) - 3);
        v_nv := change_log_place_name(v_nv, v_row.tree_id);
        continue when v_nv is null;
      end if;

      v_changes := v_changes || jsonb_build_object(
        v_label, jsonb_build_object('n', change_log_clip(v_nv))
      );
    end loop;
  end if;

  -- ── Visibility snapshot ──
  --
  -- Read from the row itself when this IS the persons row (on DELETE the
  -- table no longer has it), otherwise look it up. Fails closed: a
  -- person we can't resolve is treated as hidden.
  if tg_table_name = 'persons' then
    v_person_hidden := v_row.hidden;
  elsif v_person_id is not null then
    v_person_hidden := coalesce(
      (select p.hidden from persons p
        where p.id = v_person_id and p.tree_id = v_row.tree_id),
      true
    );
  end if;

  if v_related_id is not null then
    v_related_hidden := coalesce(
      (select p.hidden from persons p
        where p.id = v_related_id and p.tree_id = v_row.tree_id),
      true
    );
  end if;

  -- ── Write ──
  insert into change_log (
    tree_id, actor_id, actor_name,
    entity_type, entity_id,
    person_id, person_name, related_person_id, related_person_name,
    person_hidden, related_person_hidden,
    entity_label, action, changes, is_sensitive
  )
  values (
    v_row.tree_id,
    v_actor,
    (select nullif(pr.display_name, '') from profiles pr where pr.id = v_actor),
    v_entity_type,
    v_row.id,
    v_person_id,
    coalesce(v_person_name, change_log_person_name(to_jsonb(v_person_id), v_row.tree_id)),
    v_related_id,
    change_log_person_name(to_jsonb(v_related_id), v_row.tree_id),
    v_person_hidden,
    v_related_hidden,
    v_entity_label,
    v_action,
    case
      when v_sensitive then null                    -- medical: never stored
      when tg_op = 'DELETE' then null               -- the name says it all
      when v_changes = '{}'::jsonb then null
      else v_changes
    end,
    v_sensitive
  );

  return null;
end;
$$;

-- ─── Attach ────────────────────────────────────────────────────────────
--
-- places / occupations / sources are deliberately NOT logged: every
-- person save calls resolveOrCreatePlace, so a place insert rides along
-- with most edits and would drown the feed. Place changes are visible
-- through the person diff instead.

drop trigger if exists persons_change_log on persons;
create trigger persons_change_log
  after insert or update or delete on persons
  for each row execute function log_genealogy_change();

drop trigger if exists relations_change_log on relations;
create trigger relations_change_log
  after insert or update or delete on relations
  for each row execute function log_genealogy_change();

drop trigger if exists life_events_change_log on life_events;
create trigger life_events_change_log
  after insert or update or delete on life_events
  for each row execute function log_genealogy_change();

drop trigger if exists medical_conditions_change_log on medical_conditions;
create trigger medical_conditions_change_log
  after insert or update or delete on medical_conditions
  for each row execute function log_genealogy_change();

-- ─── Read path ─────────────────────────────────────────────────────────
--
-- The only way in. SECURITY DEFINER because the table grants nothing to
-- end users; the membership check below is therefore load-bearing, not
-- decorative — `public` is exposed to PostgREST, so this is directly
-- callable as /rest/v1/rpc/list_tree_changes by anyone with the anon key.
--
-- Keyset pagination on (created_at, id): stable under concurrent writes,
-- unlike OFFSET, which would skip or repeat rows as the feed grows from
-- the top.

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
