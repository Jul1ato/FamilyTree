-- Merge template: fold one or more duplicate person rows into the
-- canonical row a family reviewer confirmed is the same person (single
-- transaction).
--
-- This is a SKELETON. Keep filled-in copies on your machine, not in git.
-- Read supabase/data-fixes/README.md first for the full workflow
-- (evidence query -> family confirms -> fill this template -> run -> verify).
--
-- HOW TO USE
--   1. Copy this file to a dated name outside git, e.g.
--      ~/private-data-fixes/2026-09-03-example-merge.sql
--   2. Replace every <PLACEHOLDER> below. Search for "<" to find them all.
--   3. Run an evidence query for this island FIRST, by hand, and fill in
--      the counts/ids from what it actually returns — never guess a count.
--      The DO-block assertions abort the transaction if reality doesn't match.
--   4. Run: supabase db query --linked -f <your file>
--   5. Run a matching verify query and keep its output with the local file.
--
-- TERMINOLOGY
--   "island"    = the set of person ids being DELETED in this merge
--                 (every duplicate row, plus any placeholder/N.N. rows
--                 that only existed to be that duplicate's parent —
--                 see a duplicated couple plus placeholder parents).
--   "canonical" = the person id(s) being KEPT. Usually one id; a
--                 multi-person island (e.g. a duplicated couple) merges
--                 into a matching multi-person canonical set.
--
-- WHAT THIS TEMPLATE DOES NOT DO
--   It does not automatically repoint relations. A relation entirely
--   inside the island (both endpoints are island members) is safe to
--   let cascade away with the delete. A relation that LEAVES the island
--   (one endpoint is a real, non-duplicate person) is only safe to let
--   cascade away if the canonical side already has an equivalent edge —
--   the assertion block below is what proves that before you delete
--   anything. If an assertion tells you a leak edge has NO canonical
--   equivalent, STOP: do not weaken the assertion. Either the canonical
--   person is missing a real edge (fix that first, normally), or this
--   relation needs to be explicitly repointed the same way life_events
--   are repointed below (see README.md, "repointing a relation that
--   isn't a life_event").

begin;

-- History attribution: log_genealogy_change() (migration 0047) reads
-- auth.uid() and skips logging entirely for bare service-role writes.
-- <OWNER_AUTH_UID> is the operator's auth.users id so History credits them.
select set_config('request.jwt.claims',
  '{"sub":"<OWNER_AUTH_UID>","role":"authenticated"}', true);

do $$
declare
  -- Every person row this merge will DELETE. One dup pair is the common
  -- case (2 entries); a duplicated couple/family island can be larger —
  -- e.g. 6 entries: 2 people x 2 copies + 2 N.N. parents.
  island constant uuid[] := array[
    '<DUP_PERSON_ID_1>'::uuid  -- <DUP_PERSON_NAME_1>, report #<N>
    -- , '<DUP_PERSON_ID_2>'::uuid  -- <DUP_PERSON_NAME_2>
  ];
  -- Every person row this merge KEEPS. Usually one id.
  canonical constant uuid[] := array[
    '<CANONICAL_PERSON_ID_1>'::uuid  -- <CANONICAL_PERSON_NAME_1>
  ];
  v_tree constant uuid := '<TREE_ID>';
  n int;
begin
  -- 1. IDENTITY: the island rows are exactly who you think they are —
  --    catches a stale id from an earlier draft of this file.
  select count(*) into n from persons p
   where p.id = any(island) and p.tree_id = v_tree
     and (p.id, p.name) in (
       ('<DUP_PERSON_ID_1>'::uuid, '<DUP_PERSON_NAME_1>')
       -- , ('<DUP_PERSON_ID_2>'::uuid, '<DUP_PERSON_NAME_2>')
     );
  if n <> <ISLAND_SIZE> then raise exception 'island identity check failed (%/<ISLAND_SIZE>)', n; end if;

  -- 2. CANONICAL EXISTS: the row(s) you're merging INTO are still there.
  select count(*) into n from persons p
   where p.tree_id = v_tree and p.id = any(canonical);
  if n <> <CANONICAL_SIZE> then raise exception 'canonical check failed (%/<CANONICAL_SIZE>)', n; end if;

  -- 3. ISLAND CLOSURE: exactly the relations you expect touch the
  --    island. Re-run the evidence query if this doesn't match — a
  --    changed count usually means someone edited the tree since you
  --    last looked.
  select count(*) into n from relations r
   where r.person1_id = any(island) or r.person2_id = any(island);
  if n <> <EXPECTED_ISLAND_RELATION_COUNT> then
    raise exception 'island relation count changed (% <> <EXPECTED_ISLAND_RELATION_COUNT>)', n;
  end if;

  -- 4. LEAK EDGES: relations with exactly one endpoint in the island —
  --    i.e. connecting a duplicate to a REAL, non-duplicate person. The
  --    simplest island (an isolated duplicate pair with no outside
  --    relations) has zero leaks; leave the array empty and the
  --    exception fires on any surprise. If the island DOES touch real
  --    people (a duplicated parent with a real, non-duplicated spouse or
  --    child), enumerate every such relation
  --    id here so a NEW, unreviewed leak can't slip through silently.
  select count(*) into n from relations r
   where (r.person1_id = any(island)) <> (r.person2_id = any(island))
     and r.id not in (
       '<LEAK_RELATION_ID_1>'  -- <describe: who x who, why it's expected>
     );
  if n <> 0 then raise exception 'unexpected edge leaving the island (%)', n; end if;

  -- 5. CANONICAL EQUIVALENTS: for every leak edge listed above, prove
  --    the canonical side already has the same real-world relationship
  --    recorded. This is the actual data-preservation check — it's what
  --    makes deleting the leak edge (via cascade) safe instead of a
  --    silent loss. One OR-branch per leak edge in step 4; delete this
  --    whole block if the island has no leaks.
  select count(*) into n from relations r where
    (r.kind = 'partner'
     and least(r.person1_id, r.person2_id) = least('<CANONICAL_PERSON_ID_1>'::uuid, '<REAL_OTHER_PARTY_ID>'::uuid)
     and greatest(r.person1_id, r.person2_id) = greatest('<CANONICAL_PERSON_ID_1>'::uuid, '<REAL_OTHER_PARTY_ID>'::uuid));
    -- or (r.kind = 'parent_child' and r.person1_id = '<REAL_CHILD_ID>' and r.person2_id = '<CANONICAL_PERSON_ID_1>')
  if n <> <EXPECTED_CANONICAL_EQUIVALENT_COUNT> then
    raise exception 'canonical equivalents incomplete (%/<EXPECTED_CANONICAL_EQUIVALENT_COUNT>)', n;
  end if;

  -- 6. ATTACHMENTS: nothing else hangs off the island. photos would
  --    leave orphaned storage objects if the person_photos row vanished
  --    without a snapshot; medical is sacrosanct and this template never
  --    touches deletion_audit_medical. If this fires, STOP — go add a
  --    photos/medical snapshot step (copy the pattern from the app's
  --    deletePerson, apps/web/app/t/[treeId]/tree/[personId]/actions.ts)
  --    before proceeding, don't just raise the expected count to make it
  --    pass.
  select (select count(*) from person_photos      where person_id = any(island))
       + (select count(*) from medical_conditions where person_id = any(island))
       + (select count(*) from occupations        where person_id = any(island))
       + (select count(*) from person_sources     where person_id = any(island))
       + (select count(*) from record_hints       where person_id = any(island))
    into n;
  if n <> 0 then raise exception 'island has attachments (%), aborting', n; end if;

  -- 7. LIFE EVENTS: the exact count you're about to repoint below.
  select count(*) into n from life_events where person_id = any(island);
  if n <> <EXPECTED_LIFE_EVENT_COUNT> then
    raise exception 'life_events count changed (% <> <EXPECTED_LIFE_EVENT_COUNT>)', n;
  end if;
end $$;

-- Repoint every DISTINCT life_event (i.e. one not already duplicated on
-- the canonical side) onto the canonical person. deletion_audit does
-- NOT snapshot life_events, so anything left un-repointed here is gone
-- for good once the delete below runs — that is never acceptable
-- (data-preservation rule). List event ids explicitly, one UPDATE per
-- dup person — don't blanket-UPDATE
-- by person_id alone, or you'll silently repoint events you never
-- reviewed. List event ids explicitly, one UPDATE per dup person.
update life_events set person_id = '<CANONICAL_PERSON_ID_1>'
 where person_id = '<DUP_PERSON_ID_1>'
   and id in (
     '<LIFE_EVENT_ID_1>',
     '<LIFE_EVENT_ID_2>'
   );

-- Archive: one deletion_audit row per deleted person, same shape as the
-- app's deletePerson (apps/web/app/t/[treeId]/tree/[personId]/actions.ts)
-- so the Trash page can restore any of them individually.
insert into deletion_audit
  (tree_id, original_person_id, person_name,
   person_snapshot, relations_snapshot, photos_snapshot, deleted_by)
select p.tree_id, p.id, coalesce(p.name, ''), to_jsonb(p),
       coalesce((select jsonb_agg(to_jsonb(r)) from relations r
                  where r.person1_id = p.id or r.person2_id = p.id), '[]'::jsonb),
       '[]'::jsonb,
       '<OWNER_AUTH_UID>'
from persons p
where p.id in (
  '<DUP_PERSON_ID_1>'
  -- , '<DUP_PERSON_ID_2>'
);

-- The merge. Relations cascade; the change_log trigger writes exactly
-- one delete row per person (cascaded relation deletes are suppressed —
-- see 0047's footprint test).
delete from persons
where tree_id = '<TREE_ID>'
  and id in (
    '<DUP_PERSON_ID_1>'
    -- , '<DUP_PERSON_ID_2>'
  );

-- In-transaction sanity: abort on anything unexpected rather than commit
-- a half-understood result.
do $$
declare n int;
begin
  select count(*) into n from persons where id in (
    '<DUP_PERSON_ID_1>'
    -- , '<DUP_PERSON_ID_2>'
  );
  if n <> 0 then raise exception 'dup persons still present (%)', n; end if;

  select count(*) into n from persons where id in (
    '<CANONICAL_PERSON_ID_1>'
  );
  if n <> <CANONICAL_SIZE> then raise exception 'canonical damaged (%/<CANONICAL_SIZE>)', n; end if;

  select count(*) into n from deletion_audit
   where original_person_id in (
    '<DUP_PERSON_ID_1>'
    -- , '<DUP_PERSON_ID_2>'
   )
   and restored_at is null;
  if n <> <ISLAND_SIZE> then raise exception 'deletion_audit incomplete (%/<ISLAND_SIZE>)', n; end if;

  select count(*) into n from change_log
   where actor_id = '<OWNER_AUTH_UID>'
     and action = 'delete' and entity_type = 'person'
     and created_at > now() - interval '5 minutes';
  if n <> <ISLAND_SIZE> then raise exception 'change_log delete rows missing (%/<ISLAND_SIZE>)', n; end if;

  select count(*) into n from life_events where id in (
    '<LIFE_EVENT_ID_1>',
    '<LIFE_EVENT_ID_2>'
  ) and person_id in (
    '<CANONICAL_PERSON_ID_1>'
  );
  if n <> <EXPECTED_LIFE_EVENT_COUNT> then
    raise exception 'repointed life_events missing (%/<EXPECTED_LIFE_EVENT_COUNT>)', n;
  end if;
end $$;

commit;
