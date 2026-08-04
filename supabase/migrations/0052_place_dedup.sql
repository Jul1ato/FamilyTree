-- One row per place name, per tree — enforced by the database.
--
-- `places` has never had a unique constraint on the name. The only unique
-- is (tree_id, source_id) from 0001, and source_id is always null: the HZB
-- PLAATSEN table has no ID column, so the parser keys places by name and
-- nothing ever fills that column. The constraint has therefore never
-- rejected anything.
--
-- What that allows, and what the app then does with it:
--
--   * Two requests saving the same new town at the same moment both miss
--     the lookup and both insert. Nothing merges them afterwards.
--   * A place whose name the lookup could not match — see 0052's companion
--     change in the person actions, where an unescaped LIKE pattern made
--     "Schiedam\" fail with 22025 outright — falls through to the insert
--     branch and creates a second row on every save.
--   * With duplicates present, "match this name" has no single answer. The
--     app took the oldest, but bulk-imported rows share one created_at, so
--     the winner was whichever row the planner happened to return first. A
--     person could be repointed between identical rows by nothing more
--     than saving the drawer twice.
--
-- This migration collapses any exact duplicates that already exist and then
-- makes new ones impossible.
--
-- ── What is NOT merged, deliberately ─────────────────────────────────────
--
-- Rows whose names differ only in case ("Amsterdam" / "amsterdam") or in
-- spacing are left alone, and the index below is on the exact name rather
-- than lower(name).
--
-- The place row is what supplies the text the family reads on a person's
-- profile. Merging "amsterdam" into "Amsterdam" would silently rewrite how
-- a recorded birthplace reads — a change to genealogical data made by a
-- migration, on behalf of nobody. That is not ours to make. The app
-- resolves names case-insensitively, so the variants still behave as one
-- place when someone types either spelling; they simply stay distinct rows.
--
-- Only byte-identical names are merged, where the merge is unobservable:
-- every reader of either row sees the same string before and after.

begin;

-- Take places out of circulation for the duration.
--
-- Without this there is a window that loses data. Our repointing UPDATEs
-- below run first, then the DELETE fires each FK's `on delete set null`.
-- A DELETE holds only ROW EXCLUSIVE, which does not conflict with the
-- ROW SHARE an application's foreign-key check takes — so a person saved
-- against a doomed duplicate *after* our UPDATE pass but *before* the
-- DELETE gets their birthplace silently nulled, and this migration still
-- reports success. EXCLUSIVE conflicts with that FK check while still
-- permitting plain SELECT, so readers are unaffected and writers wait.
lock table places in exclusive mode;

-- ── Safety: every foreign key into places must be known here ────────────
--
-- All five FKs are `on delete set null`. If a sixth column were added and
-- this migration did not repoint it, deleting a duplicate row would not
-- fail — it would quietly null that column, destroying the recorded link
-- between a person and their place. Genealogical data is never allowed to
-- disappear as a side effect, so an unknown FK aborts the migration
-- instead.
do $$
declare
  v_unhandled text;
begin
  select string_agg(format('%s.%s', c.conrelid::regclass, a.attname), ', ')
    into v_unhandled
  from pg_constraint c
  join lateral unnest(c.conkey) as k(attnum) on true
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
  where c.contype = 'f'
    and c.confrelid = 'public.places'::regclass
    and not (
         (c.conrelid = 'public.persons'::regclass
            and a.attname in ('birth_place_id', 'death_place_id'))
      or (c.conrelid = 'public.relations'::regclass
            and a.attname in ('marriage_place_id', 'end_place_id'))
      or (c.conrelid = 'public.life_events'::regclass
            and a.attname = 'place_id')
    );

  if v_unhandled is not null then
    raise exception
      'places has a foreign key this migration does not repoint: %. Add it to the updates below before deleting any rows.',
      v_unhandled;
  end if;
end $$;

-- ── Collapse exact duplicates ───────────────────────────────────────────
--
-- The survivor is the oldest row, ties broken by id — the same
-- (created_at, id) order the app now uses to pick a match, so the row that
-- survives here is the row the app would already have chosen.
create temporary table place_merge on commit drop as
select
  p.id as dup_id,
  first_value(p.id) over (
    partition by p.tree_id, p.name
    order by p.created_at asc, p.id asc
  ) as canonical_id
from places p;

delete from place_merge where dup_id = canonical_id;

-- The merge is only unobservable because `name` is the whole of a place's
-- content in practice: lat/lng have never been written or read by anything,
-- and source_id is null on all but one row (PLAATSEN has no ID column, so
-- the importer never fills it). "In practice" is not "by construction",
-- though — so if a row about to be deleted carries a value the survivor
-- does not have, stop and let a person decide rather than drop it.
do $$
declare
  v_lossy text;
begin
  select string_agg(format('%s (losing row %s)', p.name, d.id), ', ')
    into v_lossy
  from place_merge m
  join places d on d.id = m.dup_id
  join places p on p.id = m.canonical_id
  where (d.source_id is not null and p.source_id is distinct from d.source_id)
     or (d.lat       is not null and p.lat       is distinct from d.lat)
     or (d.lng       is not null and p.lng       is distinct from d.lng);

  if v_lossy is not null then
    raise exception
      'refusing to merge: a duplicate place carries source_id/lat/lng the surviving row does not: %',
      v_lossy;
  end if;
end $$;

-- Repoint every reference BEFORE the delete. `on delete set null` means
-- doing this in the other order would erase the links instead of moving
-- them.
update persons p
   set birth_place_id = m.canonical_id
  from place_merge m
 where p.birth_place_id = m.dup_id;

update persons p
   set death_place_id = m.canonical_id
  from place_merge m
 where p.death_place_id = m.dup_id;

update relations r
   set marriage_place_id = m.canonical_id
  from place_merge m
 where r.marriage_place_id = m.dup_id;

update relations r
   set end_place_id = m.canonical_id
  from place_merge m
 where r.end_place_id = m.dup_id;

update life_events e
   set place_id = m.canonical_id
  from place_merge m
 where e.place_id = m.dup_id;

-- Trash keeps whole rows, not references.
--
-- deletion_audit.person_snapshot and .relations_snapshot are jsonb copies
-- taken with `select *`, so they carry the same place uuids — as plain
-- text, with no foreign key. The pg_constraint guard above cannot see
-- them by construction, and the UPDATEs above do not reach them. Deleting
-- a duplicate would leave those ids dangling, and restoring the person
-- then fails with 23503 forever: the row can never come back out of the
-- trash. Rewrite the snapshots to the surviving id first.
update deletion_audit da
   set person_snapshot = da.person_snapshot
         || jsonb_strip_nulls(jsonb_build_object(
              'birth_place_id',
              (select m.canonical_id::text from place_merge m
                where m.dup_id::text = da.person_snapshot ->> 'birth_place_id'),
              'death_place_id',
              (select m.canonical_id::text from place_merge m
                where m.dup_id::text = da.person_snapshot ->> 'death_place_id')))
 where exists (
   select 1 from place_merge m
    where m.dup_id::text in (da.person_snapshot ->> 'birth_place_id',
                             da.person_snapshot ->> 'death_place_id'));

update deletion_audit da
   set relations_snapshot = (
     select jsonb_agg(
       rel || jsonb_strip_nulls(jsonb_build_object(
         'marriage_place_id',
         (select m.canonical_id::text from place_merge m
           where m.dup_id::text = rel ->> 'marriage_place_id'),
         'end_place_id',
         (select m.canonical_id::text from place_merge m
           where m.dup_id::text = rel ->> 'end_place_id')))
       order by idx)
     from jsonb_array_elements(da.relations_snapshot) with ordinality as t(rel, idx))
 where jsonb_typeof(da.relations_snapshot) = 'array'
   and exists (
     select 1
       from jsonb_array_elements(da.relations_snapshot) as rel
       join place_merge m
         on m.dup_id::text in (rel ->> 'marriage_place_id', rel ->> 'end_place_id'));

delete from places p using place_merge m where p.id = m.dup_id;

do $$
declare
  v_merged bigint;
begin
  select count(*) into v_merged from place_merge;
  raise notice 'places: merged % duplicate row(s) into their canonical row', v_merged;
end $$;

-- ── Make new duplicates impossible ──────────────────────────────────────
--
-- If this fails with 23505 the merge above missed something; the whole
-- migration rolls back rather than leaving the table half-cleaned.
--
-- Not `concurrently`: that cannot run inside a transaction block, and this
-- table is small enough (~1.4k rows in production) that the brief lock is
-- not worth giving up atomicity for.
create unique index if not exists places_tree_name_uniq on places (tree_id, name);

-- `if not exists` matches on the index NAME alone: a same-named index that
-- is non-unique, invalid, or over different columns — say an interrupted
-- earlier run — makes the statement above a silent no-op, and this
-- migration would commit reporting success while enforcing nothing. Check
-- what we actually ended up with.
do $$
declare
  v_cols text[];
  v_unique boolean;
  v_valid boolean;
  v_unconditional boolean;
begin
  select ix.indisunique, ix.indisvalid,
         -- Only the KEY columns: indkey also lists INCLUDE columns, which
         -- do not participate in uniqueness.
         (select array_agg(a.attname order by k.ord)
            from unnest(ix.indkey[0:ix.indnkeyatts - 1]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum),
         -- A partial or expression index passes every other check while
         -- enforcing nothing outside its predicate.
         ix.indpred is null and ix.indexprs is null
    into v_unique, v_valid, v_cols, v_unconditional
  from pg_index ix
  join pg_class i on i.oid = ix.indexrelid
  join pg_class t on t.oid = ix.indrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public' and t.relname = 'places'
    and i.relname = 'places_tree_name_uniq';

  if v_cols is null then
    raise exception 'places_tree_name_uniq was not created';
  end if;
  if not v_unique or not v_valid or not v_unconditional
     or v_cols <> array['tree_id','name'] then
    raise exception
      'places_tree_name_uniq exists but does not enforce what this migration promises (unique=%, valid=%, unconditional=%, key columns=%)',
      v_unique, v_valid, v_unconditional, v_cols;
  end if;
end $$;

comment on index places_tree_name_uniq is
  'One row per exact name per tree (0052). Case variants are intentionally still allowed — the app matches names case-insensitively, but the row text is data we do not rewrite.';

commit;
